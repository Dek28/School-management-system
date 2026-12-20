import { ERROR_CODES } from '@sms/shared';
import { withTenant } from '../../database/tenant.js';
import { ApiError } from '../../utils/ApiError.js';
import { mapDbError } from '../academics/academics.service.js';
import { createStudent, enrol, findPossibleDuplicate, ruleViolation } from './core.js';
import { createStudentSchema } from './students.validation.js';
import { buildWorkbook, readWorkbook } from './xlsx.js';

export const MAX_IMPORT_ROWS = 500;

const COLUMNS = [
  ['firstName', 'First name', ['firstname', 'givenname', 'forename']],
  ['lastName', 'Last name', ['lastname', 'surname', 'familyname']],
  ['otherNames', 'Other names', ['othernames', 'middlename', 'middlenames']],
  ['dateOfBirth', 'Date of birth', ['dateofbirth', 'dob', 'birthdate']],
  ['gender', 'Gender', ['gender', 'sex']],
  ['admissionDate', 'Admission date', ['admissiondate', 'dateofadmission']],
  ['address', 'Address', ['address', 'homeaddress']],
  ['phone', 'Phone', ['phone', 'phonenumber', 'studentphone']],
  ['email', 'E-mail', ['email', 'emailaddress']],
  ['previousSchool', 'Previous school', ['previousschool']],
  ['guardianName', 'Guardian name', ['guardianname', 'parentname', 'guardian', 'parent']],
  ['guardianPhone', 'Guardian phone', ['guardianphone', 'parentphone']],
  ['guardianRelationship', 'Guardian relationship', ['guardianrelationship', 'relationship']],
  ['gradeCode', 'Grade code', ['gradecode', 'grade', 'gradelevel']],
  ['className', 'Class name', ['classname', 'class']],
];
const REQUIRED = ['firstName', 'lastName', 'dateOfBirth', 'gender'];
const ALIASES = new Map(COLUMNS.flatMap(([key, , names]) => names.map((n) => [n, key])));
const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const GENDER = {
  f: 'FEMALE',
  female: 'FEMALE',
  m: 'MALE',
  male: 'MALE',
  other: 'OTHER',
  o: 'OTHER',
};

/** A spreadsheet cell as the plain text the rules validate. */
function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v).trim();
}

const blank = (v) => (v === '' ? undefined : v);

/** Validates one row against the registration rules; returns messages and the parsed input. */
function checkRow(row, classes) {
  const errors = [];
  const gender = GENDER[row.gender.toLowerCase()];
  if (!gender) errors.push('Gender must be Female, Male or Other');
  const guardian = row.guardianName
    ? {
        fullName: row.guardianName,
        phone: blank(row.guardianPhone),
        relationship: row.guardianRelationship || 'Guardian',
      }
    : undefined;
  const contact = Object.fromEntries(
    Object.entries({
      address: row.address,
      phone: row.phone,
      email: row.email,
      previousSchool: row.previousSchool,
    }).filter(([, v]) => v),
  );
  const parsed = createStudentSchema.safeParse({
    firstName: row.firstName,
    lastName: row.lastName,
    otherNames: blank(row.otherNames),
    dateOfBirth: row.dateOfBirth,
    gender: gender ?? 'OTHER',
    admissionDate: blank(row.admissionDate),
    ...(Object.keys(contact).length && { contact }),
    ...(guardian && { guardian }),
  });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`${issue.path.join('.') || 'Row'}: ${issue.message}`);
    }
  }
  let placement = null;
  if (row.gradeCode || row.className) {
    if (!row.gradeCode || !row.className) {
      errors.push('Give both the grade code and the class name, or neither');
    } else if (!classes) {
      errors.push('Choose an academic year to place students in classes');
    } else {
      placement =
        classes.get(`${row.gradeCode.toUpperCase()}|${row.className.toLowerCase()}`) ?? null;
      if (!placement)
        errors.push(`No class "${row.className}" for grade "${row.gradeCode}" in this year`);
    }
  }
  return { errors, input: parsed.success ? parsed.data : null, placement };
}

async function classMap(tx, schoolId, academicYearId) {
  if (!academicYearId) return null;
  const year = await tx.academicYear.findFirst({ where: { schoolId, id: academicYearId } });
  if (!year) throw ApiError.notFound('Academic year not found');
  const rows = await tx.schoolClass.findMany({
    where: { schoolId, academicYearId, archivedAt: null },
    include: { gradeLevel: true },
  });
  return new Map(
    rows.map((c) => [
      `${c.gradeLevel.code.toUpperCase()}|${c.name.toLowerCase()}`,
      { classId: c.id, academicYearId, label: `${c.gradeLevel.name} – ${c.name}` },
    ]),
  );
}

export function createImportService({ prisma }) {
  const tenant = (req, fn, timeout = 60000) =>
    withTenant(prisma, req.auth.schoolId, fn, { userId: req.auth.userId, timeout });

  function template() {
    return buildWorkbook([
      {
        name: 'Students',
        widths: COLUMNS.map(() => 22),
        rows: [COLUMNS.map(([, label]) => label)],
      },
      {
        name: 'Instructions',
        widths: [28, 90],
        rows: [
          ['Column', 'Rules'],
          ['First name, Last name', 'Required.'],
          [
            'Date of birth',
            'Required, written YYYY-MM-DD (or an Excel date). Must be before the admission date.',
          ],
          ['Gender', 'Required: Female, Male or Other.'],
          ['Admission date', 'Optional, YYYY-MM-DD. Today is used when empty.'],
          ['Phone, E-mail, Address, Previous school', 'Optional. Collect only what you need.'],
          [
            'Guardian name, phone, relationship',
            'Optional. The first guardian becomes the primary guardian.',
          ],
          [
            'Grade code, Class name',
            'Optional, together. Places the student in that class of the chosen academic year.',
          ],
          [
            'Admission numbers',
            'Never typed here: the system issues them when the import is committed.',
          ],
          ['Limits', `Up to ${MAX_IMPORT_ROWS} rows per file; first sheet only.`],
        ],
      },
    ]);
  }

  /** Reads the uploaded workbook into plain-text rows keyed by column. */
  async function parse(buffer) {
    const sheet = await readWorkbook(buffer);
    if (!sheet.length) throw ruleViolation('The file is empty');
    const keys = sheet[0].map((h) => ALIASES.get(norm(h)) ?? null);
    const missing = REQUIRED.filter((k) => !keys.includes(k));
    if (missing.length) {
      const labels = missing.map((k) => COLUMNS.find((c) => c[0] === k)[1]);
      throw ruleViolation(`Missing required column(s): ${labels.join(', ')}`);
    }
    const out = [];
    sheet.slice(1).forEach((cells, i) => {
      const row = Object.fromEntries(COLUMNS.map(([k]) => [k, '']));
      keys.forEach((k, c) => {
        if (k) row[k] = cellText(cells[c]);
      });
      if (Object.values(row).some(Boolean)) out.push({ rowNumber: i + 2, values: row });
    });
    if (out.length === 0) throw ruleViolation('The file has no student rows');
    if (out.length > MAX_IMPORT_ROWS) {
      throw ruleViolation(
        `Import at most ${MAX_IMPORT_ROWS} students per file (this one has ${out.length})`,
      );
    }
    return out;
  }

  /** Checks every row (and finds duplicates) without writing anything. */
  async function preview(req, buffer, { academicYearId }) {
    const rows = await parse(buffer);
    return tenant(req, async (tx) => {
      const { schoolId } = req.auth;
      const classes = await classMap(tx, schoolId, academicYearId);
      const seen = new Map();
      const items = [];
      for (const { rowNumber, values } of rows) {
        const { errors, input, placement } = checkRow(values, classes);
        let duplicate = null;
        if (input) {
          const hit = await findPossibleDuplicate(tx, schoolId, input);
          const key = `${input.firstName}|${input.lastName}|${input.dateOfBirth}`.toLowerCase();
          if (hit)
            duplicate = { admissionNo: hit.admissionNo, name: `${hit.firstName} ${hit.lastName}` };
          else if (seen.has(key)) duplicate = { row: seen.get(key) };
          seen.set(key, seen.get(key) ?? rowNumber);
        }
        items.push({
          row: rowNumber,
          values,
          errors,
          duplicate,
          placement: placement?.label ?? null,
        });
      }
      return {
        total: items.length,
        valid: items.filter((r) => !r.errors.length && !r.duplicate).length,
        invalid: items.filter((r) => r.errors.length).length,
        duplicates: items.filter((r) => !r.errors.length && r.duplicate).length,
        rows: items,
      };
    });
  }

  /** Revalidates the rows and creates all of them or none. */
  async function commit(req, { academicYearId, allowDuplicates, rows }) {
    const ctx = { schoolId: req.auth.schoolId, audit: req.audit };
    try {
      return await tenant(req, async (tx) => {
        const classes = await classMap(tx, ctx.schoolId, academicYearId);
        const failures = [];
        const checked = [];
        const seen = new Set();
        rows.forEach((values, i) => {
          const r = checkRow(values, classes);
          if (r.errors.length) failures.push({ row: i + 1, errors: r.errors });
          checked.push(r);
        });
        if (failures.length) {
          throw new ApiError(
            422,
            ERROR_CODES.VALIDATION_ERROR,
            'Some rows are not valid; nothing was imported',
            {
              rows: failures,
            },
          );
        }
        const created = [];
        for (const [i, r] of checked.entries()) {
          const key =
            `${r.input.firstName}|${r.input.lastName}|${r.input.dateOfBirth}`.toLowerCase();
          const dup = (await findPossibleDuplicate(tx, ctx.schoolId, r.input)) || seen.has(key);
          seen.add(key);
          if (dup && !allowDuplicates) {
            throw new ApiError(
              409,
              ERROR_CODES.POSSIBLE_DUPLICATE,
              `Row ${i + 1} looks like a student who is already registered; nothing was imported`,
              { row: i + 1 },
            );
          }
          try {
            const student = await createStudent(tx, ctx, r.input, {
              source: 'IMPORT',
              duplicate: 'flag',
            });
            if (r.placement) {
              await enrol(tx, ctx, student, {
                academicYearId: r.placement.academicYearId,
                classId: r.placement.classId,
              });
            }
            created.push({ row: i + 1, id: student.id, admissionNo: student.admissionNo });
          } catch (err) {
            const e = mapDbError(err);
            if (e instanceof ApiError) {
              throw new ApiError(
                e.status,
                e.code,
                `Row ${i + 1}: ${e.message}; nothing was imported`,
                {
                  row: i + 1,
                },
              );
            }
            throw err;
          }
        }
        return { created: created.length, students: created };
      });
    } catch (err) {
      throw mapDbError(err);
    }
  }

  return { template, preview, commit };
}
