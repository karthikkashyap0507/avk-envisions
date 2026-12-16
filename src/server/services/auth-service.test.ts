import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Password reset, against an in-memory stand-in for the database and the
 * real audit trail. What matters: a student can ask by email or number and
 * get back in through a link - one they were emailed or one an admin sent
 * them - and only the newest link ever works.
 */

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({
  serverEnv: () => ({ REQUIRE_EMAIL_VERIFICATION: false }),
  publicEnv: { appUrl: 'https://avkenvisions.com', appName: 'AVK Envisions' },
}));
vi.mock('@/server/rate-limit', () => ({ rateLimit: async () => ({ allowed: true }) }));
vi.mock('@/server/auth/session', () => ({ revokeAllSessions: vi.fn(async () => {}) }));
vi.mock('@/server/auth/password', () => ({
  hashPassword: async (password: string) => `hashed:${password}`,
  verifyPassword: async (hash: string, password: string) => hash === `hashed:${password}`,
  checkPasswordStrength: (password: string) =>
    password.length >= 8 ? { valid: true, errors: [] } : { valid: false, errors: ['Too short'] },
}));

const sent: { to: string; subject: string; text: string }[] = [];
vi.mock('@/server/email', () => ({
  sendEmail: async ({ to, email }: { to: string; email: { subject: string; text: string } }) => {
    sent.push({ to, subject: email.subject, text: email.text });
    return { sent: true };
  },
}));

type Row = Record<string, unknown>;
const store = { users: [] as Row[], tokens: [] as Row[], audit: [] as Row[] };
let clock = Date.parse('2026-12-16T10:00:00Z');

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    const value = row[key];
    if (condition !== null && typeof condition === 'object' && !(condition instanceof Date)) {
      const c = condition as { in?: unknown[]; not?: unknown; gte?: Date };
      if (c.in) return c.in.includes(value);
      if ('not' in c) return value !== c.not;
      if (c.gte) return value instanceof Date && value >= c.gte;
      return false;
    }
    return value === condition;
  });
}

function pick(row: Row | undefined, select?: Row): Row | null {
  if (!row) return null;
  if (!select) return { ...row };
  const out: Row = {};
  for (const [key, wanted] of Object.entries(select)) {
    if (key === 'user' && wanted && typeof wanted === 'object') {
      out.user = pick(store.users.find((u) => u.id === row.userId), (wanted as { select: Row }).select);
    } else if (wanted) {
      out[key] = row[key];
    }
  }
  return out;
}

let ids = 0;
vi.mock('@/server/db', () => ({
  db: {
    $transaction: async (operations: Promise<unknown>[]) => Promise.all(operations),
    user: {
      findUnique: async ({ where, select }: { where: Row; select?: Row }) =>
        pick(store.users.find((u) => matches(u, where)), select),
      findFirst: async ({ where, select }: { where: Row; select?: Row }) =>
        pick(
          store.users
            .filter((u) => matches(u, where))
            .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime())[0],
          select,
        ),
      findMany: async ({ where, select }: { where: Row; select?: Row }) =>
        store.users.filter((u) => matches(u, where)).map((u) => pick(u, select)),
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const user = store.users.find((u) => matches(u, where))!;
        Object.assign(user, data);
        return user;
      },
    },
    passwordResetToken: {
      findUnique: async ({ where, select }: { where: Row; select?: Row }) =>
        pick(store.tokens.find((t) => matches(t, where)), select),
      create: async ({ data }: { data: Row }) => {
        const row = { id: `t${++ids}`, usedAt: null, createdAt: new Date(clock), ...data };
        store.tokens.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) =>
        Object.assign(store.tokens.find((t) => matches(t, where))!, data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = store.tokens.filter((t) => matches(t, where));
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      },
    },
    auditLog: {
      create: async ({ data }: { data: Row }) => {
        store.audit.push({ ...data, createdAt: new Date(clock) });
      },
      findMany: async ({ where, select }: { where: Row; select?: Row }) =>
        store.audit
          .filter((a) => matches(a, where))
          .sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime())
          .map((a) => pick(a, select)),
    },
  },
}));

const auth = await import('./auth-service');
const ADMIN = { id: 'admin1', email: 'admin@avkenvisions.com', role: 'ADMIN' };

function student(id: string, overrides: Row = {}): Row {
  return {
    id,
    name: `Student ${id}`,
    email: `${id}@example.com`,
    emailNormal: `${id}@example.com`,
    phone: '9876543210',
    role: 'STUDENT',
    status: 'ACTIVE',
    signupSource: 'REGISTERED',
    deletedAt: null,
    lastLoginAt: null,
    passwordHash: 'hashed:old-password',
    createdAt: new Date('2026-11-01T00:00:00Z'),
    ...overrides,
  };
}

/** The token at the end of the newest reset link sent by email. */
function emailedToken(): string {
  const match = sent.at(-1)?.text.match(/\/reset-password\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error('no reset link in the last email');
  return match[1]!;
}

function tick(ms: number) {
  clock += ms;
}

beforeEach(() => {
  store.users = [];
  store.tokens = [];
  store.audit = [];
  sent.length = 0;
  clock = Date.parse('2026-12-16T10:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(clock);
});

describe('requestPasswordReset', () => {
  it('emails a link that opens the reset page and works', async () => {
    store.users.push(student('s1'));
    await auth.requestPasswordReset('S1@Example.com');

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('s1@example.com');
    expect(sent[0]!.text).toContain('https://avkenvisions.com/reset-password/');

    const token = emailedToken();
    expect(await auth.isPasswordResetTokenValid(token)).toBe(true);
    await auth.resetPassword(token, 'new-password-1');
    expect(store.users[0]!.passwordHash).toBe('hashed:new-password-1');
    expect(await auth.isPasswordResetTokenValid(token)).toBe(false);
  });

  it('finds a registered account by its mobile number', async () => {
    store.users.push(student('guest', { signupSource: 'GUEST_FREE_TEST', createdAt: new Date('2026-12-01') }));
    store.users.push(student('s1'));
    await auth.requestPasswordReset('+91 98765 43210');
    expect(sent.map((m) => m.to)).toEqual(['s1@example.com']);
  });

  it('says nothing, and sends nothing, for an unknown address or number', async () => {
    store.users.push(student('s1'));
    await expect(auth.requestPasswordReset('nobody@example.com')).resolves.toBeUndefined();
    await expect(auth.requestPasswordReset('9000000000')).resolves.toBeUndefined();
    expect(sent).toEqual([]);
    expect(await auth.listPasswordResetRequests()).toEqual([]);
  });

  it('lets only the newest link work', async () => {
    store.users.push(student('s1'));
    await auth.requestPasswordReset('s1@example.com');
    const first = emailedToken();
    await auth.requestPasswordReset('s1@example.com');
    expect(await auth.isPasswordResetTokenValid(first)).toBe(false);
    expect(await auth.isPasswordResetTokenValid(emailedToken())).toBe(true);
  });

  it('refuses an expired link', async () => {
    store.users.push(student('s1'));
    await auth.requestPasswordReset('s1@example.com');
    const token = emailedToken();
    tick(61 * 60_000);
    vi.setSystemTime(clock);
    expect(await auth.isPasswordResetTokenValid(token)).toBe(false);
    await expect(auth.resetPassword(token, 'new-password-1')).rejects.toThrow(/invalid or has expired/);
  });
});

describe('isPasswordResetTokenValid', () => {
  it('refuses anything that is not a link it made', async () => {
    expect(await auth.isPasswordResetTokenValid('')).toBe(false);
    expect(await auth.isPasswordResetTokenValid('short')).toBe(false);
    expect(await auth.isPasswordResetTokenValid('x'.repeat(43))).toBe(false);
  });
});

describe('issuePasswordResetLink', () => {
  it('makes a working link, valid for a day, and cancels the emailed one', async () => {
    store.users.push(student('s1'));
    await auth.requestPasswordReset('s1@example.com');
    const emailed = emailedToken();

    const link = await auth.issuePasswordResetLink('s1', ADMIN);
    expect(link.phone).toBe('9876543210');
    expect(link.url).toMatch(/^https:\/\/avkenvisions\.com\/reset-password\/[A-Za-z0-9_-]{20,}$/);
    expect(link.expiresAt.getTime() - clock).toBe(24 * 60 * 60_000);
    expect(await auth.isPasswordResetTokenValid(emailed)).toBe(false);

    const token = link.url.split('/').at(-1)!;
    tick(23 * 60 * 60_000);
    vi.setSystemTime(clock);
    await auth.resetPassword(token, 'new-password-1');
    expect(store.users[0]!.passwordHash).toBe('hashed:new-password-1');
  });

  it('refuses admin accounts, guest leads and suspended accounts', async () => {
    store.users.push(student('a1', { role: 'ADMIN' }));
    store.users.push(student('g1', { signupSource: 'GUEST_FREE_TEST' }));
    store.users.push(student('x1', { status: 'SUSPENDED' }));
    await expect(auth.issuePasswordResetLink('a1', ADMIN)).rejects.toThrow(/student accounts/);
    await expect(auth.issuePasswordResetLink('g1', ADMIN)).rejects.toThrow(/free-test lead/);
    await expect(auth.issuePasswordResetLink('x1', ADMIN)).rejects.toThrow(/suspended/);
    await expect(auth.issuePasswordResetLink('missing', ADMIN)).rejects.toThrow();
    expect(store.tokens).toEqual([]);
  });

  it('gives no number for WhatsApp when the account has none', async () => {
    store.users.push(student('s1', { phone: null }));
    expect((await auth.issuePasswordResetLink('s1', ADMIN)).phone).toBeNull();
  });
});

describe('listPasswordResetRequests', () => {
  it('lists a student who asked, until they reset', async () => {
    store.users.push(student('s1'));
    await auth.requestPasswordReset('9876543210');

    let waiting = await auth.listPasswordResetRequests();
    expect(waiting.map((r) => r.user.id)).toEqual(['s1']);
    expect(waiting[0]!.linkIssuedAt).toBeNull();

    tick(60_000);
    const link = await auth.issuePasswordResetLink('s1', ADMIN);
    waiting = await auth.listPasswordResetRequests();
    expect(waiting[0]!.linkIssuedAt).not.toBeNull();

    tick(60_000);
    await auth.resetPassword(link.url.split('/').at(-1)!, 'new-password-1');
    expect(await auth.listPasswordResetRequests()).toEqual([]);
  });

  it('drops a student who signed in after asking', async () => {
    store.users.push(student('s1'));
    await auth.requestPasswordReset('s1@example.com');
    store.users[0]!.lastLoginAt = new Date(clock + 60_000);
    expect(await auth.listPasswordResetRequests()).toEqual([]);
  });

  it('forgets requests older than a week, and lists the newest first', async () => {
    store.users.push(student('old'), student('s1', { phone: '9123456780' }), student('s2', { phone: '9123456781' }));
    await auth.requestPasswordReset('old@example.com');
    tick(8 * 24 * 60 * 60_000);
    vi.setSystemTime(clock);
    await auth.requestPasswordReset('s1@example.com');
    tick(60_000);
    vi.setSystemTime(clock);
    await auth.requestPasswordReset('s2@example.com');
    expect((await auth.listPasswordResetRequests()).map((r) => r.user.id)).toEqual(['s2', 's1']);
  });

  it('counts a new request after a finished reset as waiting again', async () => {
    store.users.push(student('s1'));
    await auth.requestPasswordReset('s1@example.com');
    await auth.resetPassword(emailedToken(), 'new-password-1');
    tick(60_000);
    vi.setSystemTime(clock);
    await auth.requestPasswordReset('s1@example.com');
    expect((await auth.listPasswordResetRequests()).map((r) => r.user.id)).toEqual(['s1']);
  });
});
