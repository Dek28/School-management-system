import { Router } from 'express';
import { z } from 'zod';
import { nextNumber } from '../../database/numberSequence.js';
import { requirePermission, requireSchool } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { handle } from '../../utils/handle.js';
import { sendOk } from '../../utils/response.js';
import { portalStudents } from '../access/studentScope.js';
import { record, ruleViolation, toDate, today } from '../students/core.js';
import {
  BORROWER_INCLUDE,
  CIRCULATION_INCLUDE,
  COPY_INCLUDE,
  FINE_INCLUDE,
  LOAN_INCLUDE,
  giveBack,
  lend,
  lockLibrary,
  markLost,
  notFound,
  presentCirculation,
  presentCopy,
  presentFine,
  presentLoan,
  reconcile,
  renew,
  settingsOf,
  stale,
} from './core.js';

const id = z.string().uuid();
const idParams = z.object({ id }).strict();
const page = z.coerce.number().int().min(1).default(1);
const PAGE = 30;
const text = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const amount = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount such as 12.50');
const version = z.number().int().min(1);

/** ISBN-10 or ISBN-13 with a correct check digit; stored without spaces or hyphens. */
export function isIsbn(v) {
  if (/^\d{9}[\dX]$/.test(v)) {
    const sum = [...v].reduce((t, c, i) => t + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
    return sum % 11 === 0;
  }
  if (/^\d{13}$/.test(v)) {
    return [...v].reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0;
  }
  return false;
}
const isbn = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v.replace(/[\s-]/g, '').toUpperCase() : null))
  .refine((v) => v === null || isIsbn(v), 'That is not a valid ISBN');

const TERM_KINDS = ['AUTHOR', 'PUBLISHER', 'CATEGORY', 'SHELF'];
const termBody = z
  .object({ kind: z.enum(TERM_KINDS), name: z.string().trim().min(1).max(120) })
  .strict();
const bookFields = {
  title: z.string().trim().min(1).max(200),
  isbn,
  authors: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  publisher: text(120),
  category: text(120),
  publishedYear: z.number().int().min(1000).max(2100).nullish(),
  language: text(40),
};
const bookBody = z.object(bookFields).strict();
const bookUpdate = z.object({ ...bookFields, version }).strict();
const copiesBody = z
  .object({
    count: z.number().int().min(1).max(100).default(1),
    accessionNumber: text(40),
    barcode: text(40),
    shelf: text(120),
    price: amount.nullish(),
  })
  .strict()
  .refine(
    (v) => v.count === 1 || (!v.accessionNumber && !v.barcode),
    'Own numbers can be given to one copy at a time',
  );
const copyUpdate = z
  .object({
    version,
    shelf: text(120),
    condition: z.enum(['GOOD', 'DAMAGED']),
    status: z.enum(['AVAILABLE', 'LOST', 'WITHDRAWN', 'ON_LOAN']),
    price: amount.nullish(),
  })
  .strict();
const borrower = { studentId: id.nullish(), membershipId: id.nullish() };
const loanBody = z.object({ copyId: id, ...borrower }).strict();
const reservationBody = z.object({ bookId: id, ...borrower }).strict();
const settingsBody = z
  .object({
    version: z.number().int().min(0),
    loanDays: z.number().int().min(1).max(365),
    maxLoans: z.number().int().min(1).max(100),
    maxRenewals: z.number().int().min(0).max(20),
    finePerDay: amount,
  })
  .strict();

/** The id of a named author, publisher, category or shelf, creating it when new. */
async function termId(tx, schoolId, kind, name) {
  if (!name) return null;
  const found = await tx.libraryTerm.findFirst({
    where: { schoolId, kind, name: { equals: name, mode: 'insensitive' } },
  });
  return (found ?? (await tx.libraryTerm.create({ data: { schoolId, kind, name } }))).id;
}

const BOOK_INCLUDE = {
  publisher: true,
  category: true,
  bookAuthorBook: { include: { author: true }, orderBy: { position: 'asc' } },
  bookCopyBook: { select: { status: true } },
};

const presentBook = (b) => ({
  id: b.id,
  title: b.title,
  isbn: b.isbn,
  authors: b.bookAuthorBook.map((a) => a.author.name),
  publisher: b.publisher?.name ?? null,
  category: b.category?.name ?? null,
  publishedYear: b.publishedYear,
  language: b.language,
  archived: Boolean(b.archivedAt),
  copies: b.bookCopyBook.filter((c) => c.status !== 'WITHDRAWN').length,
  available: b.bookCopyBook.filter((c) => c.status === 'AVAILABLE').length,
  version: b.version,
});

/** /api/v1/library — catalogue, copies, circulation, reservations, fines and reports. */
export function createLibraryRoutes({ authenticate }) {
  const router = Router();
  router.use(authenticate, requireSchool);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const send = (method, path, guards, schemas, fn, status = 200) =>
    router[method](
      path,
      ...guards,
      validate(schemas),
      handle(async (req, res) => sendOk(res, await req.tenant((tx) => fn(tx, req)), { status })),
    );
  const read = [requirePermission('library.read')];
  const manage = [requirePermission('library.manage')];
  const desk = [requirePermission('library.circulate')];
  const ctx = (req) => ({ schoolId: req.auth.schoolId, audit: req.audit });
  const audit = (tx, req, action, type, row, extra) =>
    record(tx, ctx(req), action, type, row, extra);

  // ── Catalogue ──────────────────────────────────────────────────────────────────────────────
  const bookQuery = z.object({ page, q: z.string().trim().max(100).optional() }).strict();
  send('get', '/books', read, { query: bookQuery }, async (tx, req) => {
    const { q, page: p } = req.validated.query;
    const like = { contains: q, mode: 'insensitive' };
    const rows = await tx.book.findMany({
      where: {
        schoolId: req.auth.schoolId,
        archivedAt: null,
        ...(q && {
          OR: [
            { title: like },
            { isbn: q.replace(/[\s-]/g, '') },
            { bookAuthorBook: { some: { author: { name: like } } } },
            { category: { name: like } },
          ],
        }),
      },
      include: BOOK_INCLUDE,
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      skip: (p - 1) * PAGE,
      take: PAGE,
    });
    return rows.map(presentBook);
  });

  const loadBook = async (tx, schoolId, bookId) => {
    const book = await tx.book.findFirst({
      where: { schoolId, id: bookId },
      include: BOOK_INCLUDE,
    });
    if (!book) throw notFound('Book');
    return book;
  };
  send('get', '/books/:id', read, { params: idParams }, async (tx, req) => {
    const { schoolId } = req.auth;
    const book = await loadBook(tx, schoolId, req.validated.params.id);
    const copies = await tx.bookCopy.findMany({
      where: { schoolId, bookId: book.id },
      include: COPY_INCLUDE,
      orderBy: { accessionNumber: 'asc' },
    });
    return { ...presentBook(book), copyList: copies.map(presentCopy) };
  });

  async function saveBook(tx, req, existing) {
    const { schoolId } = req.auth;
    const { authors, publisher, category, ...input } = req.validated.body;
    delete input.version;
    if (input.isbn) {
      const clash = await tx.book.findFirst({
        where: { schoolId, isbn: input.isbn, ...(existing && { id: { not: existing.id } }) },
      });
      if (clash) throw ruleViolation(`"${clash.title}" already has that ISBN`);
    }
    const data = {
      ...input,
      publisherId: await termId(tx, schoolId, 'PUBLISHER', publisher),
      categoryId: await termId(tx, schoolId, 'CATEGORY', category),
    };
    const book = existing
      ? await tx.book.update({
          where: { schoolId_id: { schoolId, id: existing.id } },
          data: { ...data, version: { increment: 1 } },
        })
      : await tx.book.create({ data: { schoolId, ...data } });
    await tx.bookAuthor.deleteMany({ where: { schoolId, bookId: book.id } });
    const ids = [];
    for (const name of authors) ids.push(await termId(tx, schoolId, 'AUTHOR', name));
    await tx.bookAuthor.createMany({
      data: [...new Set(ids)].map((authorId, position) => ({
        schoolId,
        bookId: book.id,
        authorId,
        position,
      })),
    });
    await audit(tx, req, existing ? 'library.book.updated' : 'library.book.created', 'book', book, {
      after: { title: book.title, isbn: book.isbn },
    });
    return presentBook(await loadBook(tx, schoolId, book.id));
  }
  send('post', '/books', manage, { body: bookBody }, (tx, req) => saveBook(tx, req), 201);
  send('put', '/books/:id', manage, { params: idParams, body: bookUpdate }, async (tx, req) => {
    const book = await loadBook(tx, req.auth.schoolId, req.validated.params.id);
    if (book.version !== req.validated.body.version) throw stale();
    return saveBook(tx, req, book);
  });
  const versionBody = z.object({ version }).strict();
  const archiving = { params: idParams, body: versionBody };
  send('post', '/books/:id/archive', manage, archiving, async (tx, req) => {
    const { schoolId } = req.auth;
    const book = await loadBook(tx, schoolId, req.validated.params.id);
    if (book.version !== req.validated.body.version) throw stale();
    const out = await tx.bookCopy.count({
      where: { schoolId, bookId: book.id, status: 'ON_LOAN' },
    });
    if (out) throw ruleViolation('Copies of this book are still on loan');
    await tx.book.update({
      where: { schoolId_id: { schoolId, id: book.id } },
      data: { archivedAt: new Date(), version: { increment: 1 } },
    });
    await audit(tx, req, 'library.book.archived', 'book', book);
    return { archived: true };
  });

  const termQuery = z.object({ kind: z.enum(TERM_KINDS) }).strict();
  send('get', '/terms', read, { query: termQuery }, async (tx, req) => {
    const rows = await tx.libraryTerm.findMany({
      where: { schoolId: req.auth.schoolId, kind: req.validated.query.kind, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((t) => ({ id: t.id, name: t.name }));
  });
  send(
    'post',
    '/terms',
    manage,
    { body: termBody },
    async (tx, req) => {
      const { kind, name } = req.validated.body;
      return { id: await termId(tx, req.auth.schoolId, kind, name), name };
    },
    201,
  );

  // ── Copies ─────────────────────────────────────────────────────────────────────────────────
  const adding = { params: idParams, body: copiesBody };
  send(
    'post',
    '/books/:id/copies',
    manage,
    adding,
    async (tx, req) => {
      const { schoolId } = req.auth;
      const book = await loadBook(tx, schoolId, req.validated.params.id);
      const { count, accessionNumber, barcode, shelf, price } = req.validated.body;
      const shelfId = await termId(tx, schoolId, 'SHELF', shelf);
      const made = [];
      for (let n = 0; n < count; n += 1) {
        const accession =
          accessionNumber ?? `ACC-${String(await nextNumber(tx, 'accession')).padStart(6, '0')}`;
        const code = barcode ?? accession;
        const clash = await tx.bookCopy.findFirst({
          where: { schoolId, OR: [{ accessionNumber: accession }, { barcode: code }] },
        });
        if (clash) throw ruleViolation('That accession number or barcode is already used');
        made.push(
          await tx.bookCopy.create({
            data: {
              schoolId,
              bookId: book.id,
              accessionNumber: accession,
              barcode: code,
              shelfId,
              price: price ?? null,
            },
            include: COPY_INCLUDE,
          }),
        );
      }
      await audit(tx, req, 'library.copies.added', 'book', book, { metadata: { count } });
      return made.map(presentCopy);
    },
    201,
  );
  const changing = { params: idParams, body: copyUpdate };
  send('put', '/copies/:id', manage, changing, async (tx, req) => {
    const { schoolId } = req.auth;
    await lockLibrary(tx, schoolId);
    const copy = await tx.bookCopy.findFirst({
      where: { schoolId, id: req.validated.params.id },
      include: COPY_INCLUDE,
    });
    if (!copy) throw notFound('Copy');
    const { version: expected, shelf, condition, status, price } = req.validated.body;
    if (copy.version !== expected) throw stale();
    if ((status === 'ON_LOAN') !== (copy.status === 'ON_LOAN')) {
      throw ruleViolation('A copy is put on or taken off loan only by lending and returning it');
    }
    const saved = await tx.bookCopy.update({
      where: { schoolId_id: { schoolId, id: copy.id } },
      data: {
        shelfId: await termId(tx, schoolId, 'SHELF', shelf),
        condition,
        status,
        price: price ?? null,
        version: { increment: 1 },
      },
      include: COPY_INCLUDE,
    });
    await audit(tx, req, 'library.copy.updated', 'book_copy', saved, {
      before: { status: copy.status, condition: copy.condition },
      after: { status, condition },
    });
    return presentCopy(saved);
  });
  const lookupQuery = z.object({ code: z.string().trim().min(1).max(40) }).strict();
  send('get', '/copies/lookup', desk, { query: lookupQuery }, async (tx, req) => {
    const { code } = req.validated.query;
    const copy = await tx.bookCopy.findFirst({
      where: { schoolId: req.auth.schoolId, OR: [{ barcode: code }, { accessionNumber: code }] },
      include: COPY_INCLUDE,
    });
    if (!copy) throw notFound('Copy');
    return presentCopy(copy);
  });

  // ── Circulation ────────────────────────────────────────────────────────────────────────────
  const borrowerQuery = z.object({ q: z.string().trim().min(2).max(100) }).strict();
  send('get', '/borrowers', desk, { query: borrowerQuery }, async (tx, req) => {
    const { schoolId } = req.auth;
    const like = { contains: req.validated.query.q, mode: 'insensitive' };
    const [students, staff] = await Promise.all([
      tx.student.findMany({
        where: {
          schoolId,
          archivedAt: null,
          status: 'ACTIVE',
          OR: [{ firstName: like }, { lastName: like }],
        },
        take: 10,
        orderBy: { lastName: 'asc' },
      }),
      tx.schoolMembership.findMany({
        where: {
          schoolId,
          status: 'ACTIVE',
          user: { fullName: like },
          userRoles: { some: { role: { key: { notIn: ['STUDENT', 'PARENT'] } } } },
        },
        include: { user: { select: { fullName: true } } },
        take: 10,
      }),
    ]);
    return [
      ...students.map((s) => ({ studentId: s.id, name: `${s.firstName} ${s.lastName}` })),
      ...staff.map((m) => ({ membershipId: m.id, name: `${m.user.fullName} (staff)` })),
    ];
  });

  const loanQuery = z
    .object({
      page,
      status: z.enum(['OPEN', 'RETURNED', 'LOST', 'OVERDUE']).optional(),
      studentId: id.optional(),
      membershipId: id.optional(),
      copyId: id.optional(),
    })
    .strict();
  send('get', '/loans', desk, { query: loanQuery }, async (tx, req) => {
    const { status, page: p, ...filter } = req.validated.query;
    const rows = await tx.libraryLoan.findMany({
      where: {
        schoolId: req.auth.schoolId,
        ...filter,
        ...(status === 'OVERDUE'
          ? { status: 'OPEN', dueOn: { lt: toDate(today()) } }
          : status && { status }),
      },
      include: LOAN_INCLUDE,
      orderBy: [{ dueOn: status ? 'asc' : 'desc' }, { id: 'asc' }],
      skip: (p - 1) * PAGE,
      take: PAGE,
    });
    return rows.map(presentLoan);
  });
  send(
    'post',
    '/loans',
    desk,
    { body: loanBody },
    async (tx, req) => presentLoan(await lend(tx, ctx(req), req.validated.body)),
    201,
  );
  const act = (path, schema, fn) =>
    send('post', path, desk, { params: idParams, body: schema }, async (tx, req) =>
      presentLoan(await fn(tx, ctx(req), req.validated.params.id, req.validated.body)),
    );
  act(
    '/loans/:id/return',
    z
      .object({ version, damaged: z.boolean().default(false), damageFee: amount.nullish() })
      .strict(),
    giveBack,
  );
  act('/loans/:id/renew', versionBody, renew);
  act('/loans/:id/lost', z.object({ version, fee: amount.nullish() }).strict(), markLost);

  // ── Reservations ───────────────────────────────────────────────────────────────────────────
  const RESERVATION_INCLUDE = { ...BORROWER_INCLUDE, book: true };
  const presentReservation = (r) => ({
    id: r.id,
    bookId: r.bookId,
    title: r.book.title,
    borrower: r.student
      ? `${r.student.firstName} ${r.student.lastName}`
      : r.membership.user.fullName,
    createdAt: r.createdAt.toISOString(),
    version: r.version,
  });
  send('get', '/reservations', desk, {}, async (tx, req) => {
    const rows = await tx.libraryReservation.findMany({
      where: { schoolId: req.auth.schoolId, status: 'WAITING' },
      include: RESERVATION_INCLUDE,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(presentReservation);
  });
  send(
    'post',
    '/reservations',
    desk,
    { body: reservationBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const { bookId, studentId, membershipId } = req.validated.body;
      if (Boolean(studentId) === Boolean(membershipId)) throw ruleViolation('Choose one borrower');
      await lockLibrary(tx, schoolId);
      await loadBook(tx, schoolId, bookId);
      const found = studentId
        ? await tx.student.findFirst({ where: { schoolId, id: studentId, archivedAt: null } })
        : await tx.schoolMembership.findFirst({ where: { schoolId, id: membershipId } });
      if (!found) throw ruleViolation('That borrower does not exist');
      const who = studentId ? { studentId } : { membershipId };
      const waiting = await tx.libraryReservation.count({
        where: { schoolId, bookId, status: 'WAITING' },
      });
      const free = await tx.bookCopy.count({ where: { schoolId, bookId, status: 'AVAILABLE' } });
      if (free > waiting) throw ruleViolation('A copy is available: lend it instead');
      const dup = await tx.libraryReservation.findFirst({
        where: { schoolId, bookId, status: 'WAITING', ...who },
      });
      if (dup) throw ruleViolation('This borrower is already waiting for that title');
      const row = await tx.libraryReservation.create({
        data: { schoolId, bookId, ...who },
        include: RESERVATION_INCLUDE,
      });
      await audit(tx, req, 'library.reservation.created', 'library_reservation', row);
      return presentReservation(row);
    },
    201,
  );
  send('post', '/reservations/:id/cancel', desk, { params: idParams }, async (tx, req) => {
    const where = { schoolId: req.auth.schoolId, id: req.validated.params.id };
    const { count } = await tx.libraryReservation.updateMany({
      where: { ...where, status: 'WAITING' },
      data: { status: 'CANCELLED', version: { increment: 1 } },
    });
    if (!count) throw notFound('Reservation');
    await audit(tx, req, 'library.reservation.cancelled', 'library_reservation', { id: where.id });
    return { cancelled: true };
  });

  // ── Fines ──────────────────────────────────────────────────────────────────────────────────
  const fineQuery = z
    .object({ page, status: z.enum(['OPEN', 'PAID', 'WAIVED']).optional() })
    .strict();
  send('get', '/fines', desk, { query: fineQuery }, async (tx, req) => {
    const { status, page: p } = req.validated.query;
    const rows = await tx.libraryFine.findMany({
      where: { schoolId: req.auth.schoolId, ...(status && { status }) },
      include: FINE_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (p - 1) * PAGE,
      take: PAGE,
    });
    return rows.map(presentFine);
  });
  const settle = z
    .object({ version, outcome: z.enum(['PAID', 'WAIVED']), note: text(200) })
    .strict();
  send('post', '/fines/:id/settle', desk, { params: idParams, body: settle }, async (tx, req) => {
    const { schoolId, userId, permissions } = req.auth;
    const { version: expected, outcome, note } = req.validated.body;
    // Forgiving money needs the manager's permission and a reason.
    if (outcome === 'WAIVED' && (!permissions.has('library.manage') || !note)) {
      throw ruleViolation('Waiving a fine needs a reason and permission to manage the library');
    }
    const where = { schoolId, id: req.validated.params.id };
    const { count } = await tx.libraryFine.updateMany({
      where: { ...where, status: 'OPEN', version: expected },
      data: {
        status: outcome,
        note,
        settledAt: new Date(),
        settledById: userId,
        version: { increment: 1 },
      },
    });
    if (!count) throw stale();
    const fine = await tx.libraryFine.findFirst({ where, include: FINE_INCLUDE });
    await audit(tx, req, `library.fine.${outcome.toLowerCase()}`, 'library_fine', fine, {
      after: { amount: String(fine.amount), note },
    });
    return presentFine(fine);
  });

  // ── Offline records to reconcile ───────────────────────────────────────────────────────────
  send('get', '/circulation', desk, {}, async (tx, req) => {
    const rows = await tx.libraryCirculation.findMany({
      where: { schoolId: req.auth.schoolId, status: 'NEEDS_REVIEW' },
      include: CIRCULATION_INCLUDE,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(presentCirculation);
  });
  for (const action of ['apply', 'dismiss']) {
    const input = { params: idParams, body: versionBody };
    send('post', `/circulation/:id/${action}`, desk, input, async (tx, req) =>
      presentCirculation(
        await reconcile(tx, ctx(req), req.validated.params.id, {
          version: req.validated.body.version,
          action,
        }),
      ),
    );
  }

  // ── Settings and reports ───────────────────────────────────────────────────────────────────
  send('get', '/settings', desk, {}, (tx, req) => settingsOf(tx, req.auth.schoolId));
  send('put', '/settings', manage, { body: settingsBody }, async (tx, req) => {
    const { schoolId } = req.auth;
    const { version: expected, ...data } = req.validated.body;
    const current = await tx.librarySetting.findFirst({ where: { schoolId } });
    if ((current?.version ?? 0) !== expected) throw stale();
    const row = current
      ? await tx.librarySetting.update({
          where: { schoolId_id: { schoolId, id: current.id } },
          data: { ...data, version: { increment: 1 } },
        })
      : await tx.librarySetting.create({ data: { schoolId, ...data } });
    await audit(tx, req, 'library.settings.saved', 'library_settings', row, { after: data });
    return settingsOf(tx, schoolId);
  });

  send('get', '/reports', desk, {}, async (tx, req) => {
    const { schoolId } = req.auth;
    const [titles, copies, overdue, fines, popular, review] = await Promise.all([
      tx.book.count({ where: { schoolId, archivedAt: null } }),
      tx.bookCopy.groupBy({ by: ['status'], where: { schoolId }, _count: true }),
      tx.libraryLoan.count({ where: { schoolId, status: 'OPEN', dueOn: { lt: toDate(today()) } } }),
      tx.libraryFine.groupBy({
        by: ['status'],
        where: { schoolId },
        _sum: { amount: true },
        _count: true,
      }),
      tx.$queryRaw`
        SELECT b.id, b.title, count(*)::int AS loans
          FROM library_loans l
          JOIN book_copies c ON c.school_id = l.school_id AND c.id = l.copy_id
          JOIN books b ON b.school_id = c.school_id AND b.id = c.book_id
         WHERE l.school_id = ${schoolId}::uuid
         GROUP BY b.id, b.title
         ORDER BY loans DESC, b.title
         LIMIT 10`,
      tx.libraryCirculation.count({ where: { schoolId, status: 'NEEDS_REVIEW' } }),
    ]);
    return {
      titles,
      copies: Object.fromEntries(copies.map((c) => [c.status, c._count])),
      overdue,
      needsReview: review,
      fines: Object.fromEntries(
        fines.map((f) => [f.status, { count: f._count, total: f._sum.amount.toFixed(2) }]),
      ),
      popular,
    };
  });

  // ── A borrower's own history ───────────────────────────────────────────────────────────────
  send('get', '/mine', read, {}, async (tx, req) => {
    const { schoolId, membershipId } = req.auth;
    const portal = await portalStudents(tx, req.auth);
    const where = {
      schoolId,
      OR: [{ membershipId }, { studentId: { in: [...portal.self, ...portal.children] } }],
    };
    const [loans, fines] = await Promise.all([
      tx.libraryLoan.findMany({
        where,
        include: LOAN_INCLUDE,
        orderBy: [{ loanedOn: 'desc' }, { id: 'asc' }],
        take: 100,
      }),
      tx.libraryFine.findMany({ where, include: FINE_INCLUDE, orderBy: { createdAt: 'desc' } }),
    ]);
    return { loans: loans.map(presentLoan), fines: fines.map(presentFine) };
  });

  return router;
}
