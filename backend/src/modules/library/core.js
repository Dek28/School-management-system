/**
 * Circulation rules. Every function runs inside the caller's tenant transaction. The database
 * itself allows one open loan per copy and keeps the copy's status in step with it.
 */
import { ERROR_CODES, fromCents, toCents } from '@sms/shared';
import { ApiError } from '../../utils/ApiError.js';
import { record, ruleViolation, toDate, today } from '../students/core.js';

export const notFound = (what) => new ApiError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
export const stale = () =>
  new ApiError(409, ERROR_CODES.VERSION_CONFLICT, 'This was changed meanwhile. Reload and retry.');

const DAY = 86_400_000;
export const day = (d) => (d ? d.toISOString().slice(0, 10) : null);
const addDays = (s, n) => day(new Date(toDate(s).getTime() + n * DAY));
const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / DAY);
const money = (v) => (v === null || v === undefined ? null : fromCents(toCents(v)));

const DEFAULTS = { loanDays: 14, maxLoans: 3, maxRenewals: 2, finePerDay: '0.00', version: 0 };

export async function settingsOf(tx, schoolId) {
  const row = await tx.librarySetting.findFirst({ where: { schoolId } });
  if (!row) return DEFAULTS;
  const { loanDays, maxLoans, maxRenewals, finePerDay, version } = row;
  return { loanDays, maxLoans, maxRenewals, finePerDay: money(finePerDay), version };
}

/** One circulation change per school at a time, so limits and reservation order hold. */
export const lockLibrary = (tx, schoolId) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`library:${schoolId}`}))`;

export const BORROWER_INCLUDE = {
  student: { select: { firstName: true, lastName: true } },
  membership: { select: { user: { select: { fullName: true } } } },
};
const borrowerName = (row) =>
  row.student
    ? `${row.student.firstName} ${row.student.lastName}`
    : (row.membership?.user.fullName ?? '');

export const LOAN_INCLUDE = { ...BORROWER_INCLUDE, copy: { include: { book: true } } };
export const presentLoan = (l) => ({
  id: l.id,
  copyId: l.copyId,
  accessionNumber: l.copy.accessionNumber,
  title: l.copy.book.title,
  studentId: l.studentId,
  membershipId: l.membershipId,
  borrower: borrowerName(l),
  loanedOn: day(l.loanedOn),
  dueOn: day(l.dueOn),
  returnedOn: day(l.returnedOn),
  status: l.status,
  overdue: l.status === 'OPEN' && day(l.dueOn) < today(),
  renewals: l.renewals,
  source: l.source,
  version: l.version,
});

export const FINE_INCLUDE = { ...BORROWER_INCLUDE, loan: { include: LOAN_INCLUDE } };
export const presentFine = (f) => ({
  id: f.id,
  loanId: f.loanId,
  borrower: borrowerName(f),
  title: f.loan.copy.book.title,
  accessionNumber: f.loan.copy.accessionNumber,
  kind: f.kind,
  amount: money(f.amount),
  status: f.status,
  note: f.note,
  settledAt: f.settledAt?.toISOString() ?? null,
  version: f.version,
});

export const COPY_INCLUDE = { book: true, shelf: true };
export const presentCopy = (c) => ({
  id: c.id,
  bookId: c.bookId,
  title: c.book.title,
  accessionNumber: c.accessionNumber,
  barcode: c.barcode,
  shelfId: c.shelfId,
  shelf: c.shelf?.name ?? null,
  condition: c.condition,
  status: c.status,
  price: money(c.price),
  version: c.version,
});

export const CIRCULATION_INCLUDE = {
  student: { select: { firstName: true, lastName: true } },
  copy: { include: { book: true } },
};
export const presentCirculation = (r) => ({
  id: r.id,
  type: r.type,
  copyId: r.copyId,
  accessionNumber: r.copy.accessionNumber,
  title: r.copy.book.title,
  studentId: r.studentId,
  borrower: r.student ? `${r.student.firstName} ${r.student.lastName}` : null,
  onDate: day(r.onDate),
  status: r.status,
  problem: r.problem,
  loanId: r.loanId,
  version: r.version,
});

async function assertBorrower(tx, schoolId, { studentId, membershipId }) {
  if (Boolean(studentId) === Boolean(membershipId)) throw ruleViolation('Choose one borrower');
  const found = studentId
    ? await tx.student.findFirst({
        where: { schoolId, id: studentId, archivedAt: null, status: 'ACTIVE' },
      })
    : await tx.schoolMembership.findFirst({
        where: { schoolId, id: membershipId, status: 'ACTIVE' },
      });
  if (!found) throw ruleViolation('That borrower is not active in this school');
}

const who = ({ studentId, membershipId }) => (studentId ? { studentId } : { membershipId });

/**
 * Lends one physical copy. `lax` is for loans that already happened offline: the book is in the
 * borrower's hands, so limits and reservation order are not applied, but the copy and the
 * borrower must still be right.
 */
export async function lend(tx, ctx, input, { loanedOn = today(), source = 'ONLINE' } = {}) {
  const { schoolId } = ctx;
  const lax = source === 'OFFLINE';
  await lockLibrary(tx, schoolId);
  await assertBorrower(tx, schoolId, input);
  const copy = await tx.bookCopy.findFirst({
    where: { schoolId, id: input.copyId },
    include: { book: true },
  });
  if (!copy) throw notFound('Copy');
  if (copy.status !== 'AVAILABLE') {
    const open = await tx.libraryLoan.findFirst({
      where: { schoolId, copyId: copy.id, status: 'OPEN' },
      include: BORROWER_INCLUDE,
    });
    throw ruleViolation(
      open
        ? `This copy is already on loan to ${borrowerName(open)}`
        : `This copy is ${copy.status.toLowerCase()}`,
    );
  }
  const settings = await settingsOf(tx, schoolId);
  const borrower = who(input);
  if (!lax) {
    const open = await tx.libraryLoan.findMany({
      where: { schoolId, status: 'OPEN', ...borrower },
      select: { dueOn: true },
    });
    if (open.length >= settings.maxLoans) {
      throw ruleViolation(`The borrower already has ${open.length} books (the limit)`);
    }
    if (open.some((l) => day(l.dueOn) < today())) {
      throw ruleViolation('The borrower has an overdue book to return first');
    }
    // People waiting for this title come first.
    const queue = await tx.libraryReservation.findMany({
      where: { schoolId, bookId: copy.bookId, status: 'WAITING' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const mine = queue.findIndex((r) =>
      input.studentId ? r.studentId === input.studentId : r.membershipId === input.membershipId,
    );
    const ahead = mine === -1 ? queue.length : mine;
    const available = await tx.bookCopy.count({
      where: { schoolId, bookId: copy.bookId, status: 'AVAILABLE' },
    });
    if (available <= ahead) throw ruleViolation('This title is reserved for someone else');
  }
  const loan = await tx.libraryLoan.create({
    data: {
      schoolId,
      copyId: copy.id,
      ...borrower,
      loanedOn: toDate(loanedOn),
      dueOn: toDate(addDays(loanedOn, settings.loanDays)),
      source,
      issuedById: ctx.audit.userId,
    },
    include: LOAN_INCLUDE,
  });
  await tx.libraryReservation.updateMany({
    where: { schoolId, bookId: copy.bookId, status: 'WAITING', ...borrower },
    data: { status: 'FULFILLED' },
  });
  await record(tx, ctx, 'library.loan.issued', 'library_loan', loan, {
    after: { copyId: copy.id, ...borrower, source },
  });
  return loan;
}

async function openLoan(tx, schoolId, loanId, version) {
  await lockLibrary(tx, schoolId);
  const loan = await tx.libraryLoan.findFirst({
    where: { schoolId, id: loanId },
    include: LOAN_INCLUDE,
  });
  if (!loan) throw notFound('Loan');
  if (version !== undefined && loan.version !== version) throw stale();
  if (loan.status !== 'OPEN') throw ruleViolation('This loan is already closed');
  return loan;
}

async function charge(tx, schoolId, loan, kind, cents) {
  if (cents <= 0n) return;
  await tx.libraryFine.create({
    data: {
      schoolId,
      loanId: loan.id,
      studentId: loan.studentId,
      membershipId: loan.membershipId,
      kind,
      amount: fromCents(cents),
    },
  });
}

async function chargeOverdue(tx, schoolId, loan, onDate) {
  const late = daysBetween(day(loan.dueOn), onDate);
  if (late <= 0) return;
  const { finePerDay } = await settingsOf(tx, schoolId);
  await charge(tx, schoolId, loan, 'OVERDUE', toCents(finePerDay) * BigInt(late));
}

export async function giveBack(
  tx,
  ctx,
  loanId,
  { version, returnedOn = today(), damaged = false, damageFee } = {},
) {
  const { schoolId } = ctx;
  const loan = await openLoan(tx, schoolId, loanId, version);
  if (returnedOn < day(loan.loanedOn)) throw ruleViolation('A book cannot return before it left');
  const saved = await tx.libraryLoan.update({
    where: { schoolId_id: { schoolId, id: loan.id } },
    data: {
      status: 'RETURNED',
      returnedOn: toDate(returnedOn),
      returnedById: ctx.audit.userId,
      version: { increment: 1 },
    },
    include: LOAN_INCLUDE,
  });
  await chargeOverdue(tx, schoolId, loan, returnedOn);
  if (damaged) {
    await tx.bookCopy.update({
      where: { schoolId_id: { schoolId, id: loan.copyId } },
      data: { condition: 'DAMAGED', version: { increment: 1 } },
    });
    if (damageFee) await charge(tx, schoolId, loan, 'DAMAGED', toCents(damageFee));
  }
  await record(tx, ctx, 'library.loan.returned', 'library_loan', saved, { after: { damaged } });
  return saved;
}

export async function renew(tx, ctx, loanId, { version }) {
  const { schoolId } = ctx;
  const loan = await openLoan(tx, schoolId, loanId, version);
  const settings = await settingsOf(tx, schoolId);
  if (day(loan.dueOn) < today()) throw ruleViolation('An overdue book cannot be renewed');
  if (loan.renewals >= settings.maxRenewals) throw ruleViolation('No renewals are left');
  const waiting = await tx.libraryReservation.count({
    where: { schoolId, bookId: loan.copy.bookId, status: 'WAITING' },
  });
  if (waiting) throw ruleViolation('Someone is waiting for this title');
  const later = addDays(today(), settings.loanDays);
  const saved = await tx.libraryLoan.update({
    where: { schoolId_id: { schoolId, id: loan.id } },
    data: {
      dueOn: later > day(loan.dueOn) ? toDate(later) : loan.dueOn,
      renewals: { increment: 1 },
      version: { increment: 1 },
    },
    include: LOAN_INCLUDE,
  });
  await record(tx, ctx, 'library.loan.renewed', 'library_loan', saved);
  return saved;
}

/** The book will not come back: overdue fine plus the copy's price (or the fee given). */
export async function markLost(tx, ctx, loanId, { version, fee }) {
  const { schoolId } = ctx;
  const loan = await openLoan(tx, schoolId, loanId, version);
  const saved = await tx.libraryLoan.update({
    where: { schoolId_id: { schoolId, id: loan.id } },
    data: { status: 'LOST', version: { increment: 1 } },
    include: LOAN_INCLUDE,
  });
  await chargeOverdue(tx, schoolId, loan, today());
  await charge(tx, schoolId, loan, 'LOST', toCents(fee ?? loan.copy.price ?? '0'));
  await record(tx, ctx, 'library.loan.lost', 'library_loan', saved);
  return saved;
}

/** Carries out a loan or return recorded on a device. Throws if the facts do not allow it. */
async function carryOut(tx, ctx, request) {
  const { schoolId } = ctx;
  const onDate = day(request.onDate);
  if (request.type === 'LOAN') {
    return lend(
      tx,
      ctx,
      { copyId: request.copyId, studentId: request.studentId },
      { loanedOn: onDate, source: 'OFFLINE' },
    );
  }
  const open = await tx.libraryLoan.findFirst({
    where: { schoolId, copyId: request.copyId, status: 'OPEN' },
  });
  if (!open) throw ruleViolation('This copy was not on loan');
  if (request.studentId && open.studentId !== request.studentId) {
    throw ruleViolation('This copy is on loan to someone else');
  }
  return giveBack(tx, ctx, open.id, { returnedOn: onDate });
}

/**
 * What happened offline is never thrown away: if it no longer fits (for example two devices lent
 * the same copy), it is kept for a librarian to reconcile.
 */
export async function circulateOffline(tx, ctx, id, input) {
  const { schoolId } = ctx;
  await lockLibrary(tx, schoolId);
  const copy = await tx.bookCopy.findFirst({ where: { schoolId, id: input.copyId } });
  if (!copy) throw ruleViolation('That copy does not exist');
  const student = input.studentId
    ? await tx.student.findFirst({ where: { schoolId, id: input.studentId } })
    : null;
  if (input.studentId && !student) throw ruleViolation('That student does not exist');
  const request = {
    id,
    schoolId,
    type: input.type,
    copyId: copy.id,
    studentId: input.studentId,
    onDate: toDate(input.onDate),
    createdById: ctx.audit.userId,
  };
  let outcome;
  try {
    if (input.onDate > today()) throw ruleViolation('The date is in the future');
    // Rule checks all happen before anything is written, so a refusal leaves no half change.
    const loan = await carryOut(tx, ctx, request);
    outcome = { status: 'APPLIED', loanId: loan.id };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    outcome = { status: 'NEEDS_REVIEW', problem: err.message.slice(0, 200) };
  }
  const row = await tx.libraryCirculation.create({
    data: { ...request, ...outcome },
    include: CIRCULATION_INCLUDE,
  });
  if (row.status === 'NEEDS_REVIEW') {
    await record(tx, ctx, 'library.circulation.conflict', 'library_circulation', row, {
      metadata: { problem: row.problem },
    });
  }
  return row;
}

/** A librarian applies (after fixing the cause) or dismisses a held record. */
export async function reconcile(tx, ctx, id, { version, action }) {
  const { schoolId } = ctx;
  await lockLibrary(tx, schoolId);
  const request = await tx.libraryCirculation.findFirst({ where: { schoolId, id } });
  if (!request) throw notFound('Record');
  if (request.version !== version) throw stale();
  if (request.status !== 'NEEDS_REVIEW') throw ruleViolation('This was already dealt with');
  const data =
    action === 'apply'
      ? { status: 'APPLIED', loanId: (await carryOut(tx, ctx, request)).id, problem: null }
      : { status: 'DISMISSED' };
  const saved = await tx.libraryCirculation.update({
    where: { schoolId_id: { schoolId, id } },
    data: { ...data, version: { increment: 1 } },
    include: CIRCULATION_INCLUDE,
  });
  await record(tx, ctx, `library.circulation.${action}`, 'library_circulation', saved);
  return saved;
}
