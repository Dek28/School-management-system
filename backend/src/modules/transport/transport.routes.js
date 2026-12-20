/**
 * Vehicles, drivers, routes and who rides them. A route never holds more students than its
 * vehicle seats, and a student is billed at most once per month.
 */
import { z } from 'zod';
import { requirePermission } from '../../middleware/auth.js';
import { createInvoice, currencyOf } from '../finance/core.js';
import { ruleViolation, toDate, today } from '../students/core.js';
import {
  amount,
  audit,
  day,
  id,
  idParams,
  isoDay,
  lock,
  name,
  notFound,
  optional,
  personName,
  schoolRouter,
  staffLookups,
  stale,
  version,
  versionBody,
} from '../hr/common.js';

const vehicleFields = {
  plate: name(20),
  name: name(80),
  capacity: z.number().int().min(1).max(200),
};
const driverBody = z
  .object({
    staffId: id.nullish(),
    name: name(150),
    licenceNo: name(40),
    licenceExpiry: isoDay,
    phone: optional(30),
  })
  .strict();
const routeFields = {
  name: name(80),
  vehicleId: id.nullish(),
  driverId: id.nullish(),
  fee: amount,
};
const pickupBody = z
  .object({
    name: name(120),
    pickupTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 07:15')
      .nullish(),
  })
  .strict();
const assignBody = z.object({ studentId: id, pickupId: id, startDate: isoDay.optional() }).strict();
const serviceBody = z
  .object({ vehicleId: id, title: name(120), dueOn: isoDay, note: optional(300) })
  .strict();
const doneBody = z
  .object({ version, doneOn: isoDay, cost: amount.nullish(), nextDueOn: isoDay.nullish() })
  .strict();
const billBody = z
  .object({
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    academicYearId: id,
    feeCategoryId: id,
    dueDate: isoDay,
  })
  .strict();

const current = { endDate: null };

export function createTransportRoutes({ authenticate }) {
  const { router, send } = schoolRouter(authenticate);
  const read = [requirePermission('transport.read')];
  const manage = [requirePermission('transport.manage')];
  const bill = [requirePermission('transport.read'), requirePermission('finance.manage')];
  const transportLock = (tx, req) => lock(tx, `transport:${req.auth.schoolId}`);

  // ── Vehicles and drivers ───────────────────────────────────────────────────────────────────
  send('get', '/lookups', manage, {}, (tx, req) => staffLookups(tx, req.auth.schoolId));
  send('get', '/vehicles', read, {}, async (tx, req) => {
    const rows = await tx.vehicle.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      orderBy: { plate: 'asc' },
    });
    return rows.map((v) => ({
      id: v.id,
      plate: v.plate,
      name: v.name,
      capacity: v.capacity,
      version: v.version,
    }));
  });
  send(
    'post',
    '/vehicles',
    manage,
    { body: z.object(vehicleFields).strict() },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const data = req.validated.body;
      if (await tx.vehicle.findFirst({ where: { schoolId, plate: data.plate } })) {
        throw ruleViolation('A vehicle with that plate is already registered');
      }
      const row = await tx.vehicle.create({ data: { schoolId, ...data } });
      await audit(tx, req, 'transport.vehicle.created', 'vehicle', row);
      return { id: row.id, ...data };
    },
    201,
  );
  const vehicleUpdate = z.object({ version, ...vehicleFields }).strict();
  send(
    'patch',
    '/vehicles/:id',
    manage,
    { params: idParams, body: vehicleUpdate },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const { version: expected, ...data } = req.validated.body;
      const vehicleId = req.validated.params.id;
      await transportLock(tx, req);
      const riders = await tx.transportAssignment.count({
        where: { schoolId, ...current, route: { vehicleId, archivedAt: null } },
      });
      if (riders > data.capacity) throw ruleViolation(`${riders} students already ride in it`);
      const { count } = await tx.vehicle.updateMany({
        where: { schoolId, id: vehicleId, version: expected },
        data: { ...data, version: { increment: 1 } },
      });
      if (!count) throw stale();
      await audit(tx, req, 'transport.vehicle.updated', 'vehicle', { id: vehicleId });
      return { id: vehicleId, ...data };
    },
  );

  send('get', '/drivers', read, {}, async (tx, req) => {
    const rows = await tx.driver.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      licenceNo: d.licenceNo,
      licenceExpiry: day(d.licenceExpiry),
      expired: day(d.licenceExpiry) < today(),
      phone: d.phone,
    }));
  });
  send(
    'post',
    '/drivers',
    manage,
    { body: driverBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const { licenceExpiry, staffId, ...data } = req.validated.body;
      if (staffId && !(await tx.staffMember.findFirst({ where: { schoolId, id: staffId } }))) {
        throw ruleViolation('That staff member does not exist');
      }
      if (await tx.driver.findFirst({ where: { schoolId, licenceNo: data.licenceNo } })) {
        throw ruleViolation('That licence number is already registered');
      }
      const row = await tx.driver.create({
        data: {
          ...data,
          schoolId,
          staffId: staffId ?? null,
          licenceExpiry: toDate(licenceExpiry),
        },
      });
      await audit(tx, req, 'transport.driver.created', 'driver', row);
      return { id: row.id };
    },
    201,
  );

  // ── Routes and pickup points ───────────────────────────────────────────────────────────────
  const ROUTE_INCLUDE = {
    vehicle: true,
    driver: true,
    pickupPointRoute: { where: { archivedAt: null }, orderBy: { pickupTime: 'asc' } },
    transportAssignmentRoute: { where: current },
  };
  const presentRoute = (r) => ({
    id: r.id,
    name: r.name,
    vehicleId: r.vehicleId,
    vehicle: r.vehicle?.plate ?? null,
    capacity: r.vehicle?.capacity ?? 0,
    assigned: r.transportAssignmentRoute.length,
    driverId: r.driverId,
    driver: r.driver?.name ?? null,
    fee: r.fee.toFixed(2),
    pickups: r.pickupPointRoute.map((p) => ({ id: p.id, name: p.name, time: p.pickupTime })),
    version: r.version,
  });
  const checkRoute = async (tx, req, data, routeId) => {
    const { schoolId } = req.auth;
    const clash = await tx.transportRoute.findFirst({
      where: { schoolId, name: data.name, NOT: routeId ? { id: routeId } : undefined },
    });
    if (clash) throw ruleViolation('A route with that name already exists');
    if (data.driverId) {
      const driver = await tx.driver.findFirst({
        where: { schoolId, id: data.driverId, archivedAt: null },
      });
      if (!driver) throw ruleViolation('That driver does not exist');
      if (day(driver.licenceExpiry) < today()) {
        throw ruleViolation('That driver’s licence has expired');
      }
    }
    const riders = routeId
      ? await tx.transportAssignment.count({ where: { schoolId, routeId, ...current } })
      : 0;
    if (!data.vehicleId) {
      if (riders) throw ruleViolation('Students ride this route; it needs a vehicle');
      return;
    }
    const vehicle = await tx.vehicle.findFirst({
      where: { schoolId, id: data.vehicleId, archivedAt: null },
    });
    if (!vehicle) throw ruleViolation('That vehicle does not exist');
    const other = await tx.transportRoute.findFirst({
      where: {
        schoolId,
        vehicleId: vehicle.id,
        archivedAt: null,
        NOT: routeId ? { id: routeId } : undefined,
      },
    });
    if (other) throw ruleViolation(`That vehicle already serves ${other.name}`);
    if (riders > vehicle.capacity) {
      throw ruleViolation(`${riders} students ride this route; that vehicle is too small`);
    }
  };

  send('get', '/routes', read, {}, async (tx, req) => {
    const rows = await tx.transportRoute.findMany({
      where: { schoolId: req.auth.schoolId, archivedAt: null },
      include: ROUTE_INCLUDE,
      orderBy: { name: 'asc' },
    });
    return rows.map(presentRoute);
  });
  const loadRoute = async (tx, req) => {
    const route = await tx.transportRoute.findFirst({
      where: { schoolId: req.auth.schoolId, id: req.validated.params.id, archivedAt: null },
      include: ROUTE_INCLUDE,
    });
    if (!route) throw notFound('Route');
    return route;
  };
  send(
    'post',
    '/routes',
    manage,
    { body: z.object(routeFields).strict() },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const data = req.validated.body;
      await transportLock(tx, req);
      await checkRoute(tx, req, data);
      const row = await tx.transportRoute.create({
        data: { schoolId, ...data },
        include: ROUTE_INCLUDE,
      });
      await audit(tx, req, 'transport.route.created', 'transport_route', row);
      return presentRoute(row);
    },
    201,
  );
  const routeUpdate = z.object({ version, ...routeFields }).strict();
  send('patch', '/routes/:id', manage, { params: idParams, body: routeUpdate }, async (tx, req) => {
    const { schoolId } = req.auth;
    const { version: expected, ...data } = req.validated.body;
    await transportLock(tx, req);
    const route = await loadRoute(tx, req);
    await checkRoute(tx, req, data, route.id);
    const { count } = await tx.transportRoute.updateMany({
      where: { schoolId, id: route.id, version: expected },
      data: {
        ...data,
        vehicleId: data.vehicleId ?? null,
        driverId: data.driverId ?? null,
        version: { increment: 1 },
      },
    });
    if (!count) throw stale();
    await audit(tx, req, 'transport.route.updated', 'transport_route', route);
    return presentRoute(await loadRoute(tx, req));
  });
  send(
    'post',
    '/routes/:id/pickups',
    manage,
    { params: idParams, body: pickupBody },
    async (tx, req) => {
      const route = await loadRoute(tx, req);
      const row = await tx.pickupPoint.create({
        data: { schoolId: req.auth.schoolId, routeId: route.id, ...req.validated.body },
      });
      await audit(tx, req, 'transport.pickup.created', 'pickup_point', row);
      return { id: row.id };
    },
    201,
  );

  // ── Students ───────────────────────────────────────────────────────────────────────────────
  send('get', '/routes/:id/students', read, { params: idParams }, async (tx, req) => {
    const rows = await tx.transportAssignment.findMany({
      where: { schoolId: req.auth.schoolId, routeId: req.validated.params.id, ...current },
      include: { student: true, pickup: true },
      orderBy: { student: { firstName: 'asc' } },
    });
    return rows.map((a) => ({
      id: a.id,
      studentId: a.studentId,
      studentName: personName(a.student),
      admissionNo: a.student.admissionNo,
      pickup: a.pickup.name,
      startDate: day(a.startDate),
      version: a.version,
    }));
  });
  send(
    'post',
    '/assignments',
    manage,
    { body: assignBody },
    async (tx, req) => {
      const { schoolId, userId } = req.auth;
      const { studentId, pickupId, startDate = today() } = req.validated.body;
      await transportLock(tx, req);
      const student = await tx.student.findFirst({
        where: { schoolId, id: studentId, archivedAt: null, status: 'ACTIVE' },
      });
      if (!student) throw ruleViolation('Choose an active student');
      const pickup = await tx.pickupPoint.findFirst({
        where: { schoolId, id: pickupId, archivedAt: null },
        include: { route: { include: ROUTE_INCLUDE } },
      });
      if (!pickup || pickup.route.archivedAt) throw ruleViolation('Choose a pickup point');
      if (await tx.transportAssignment.findFirst({ where: { schoolId, studentId, ...current } })) {
        throw ruleViolation('This student already has a place; end it first');
      }
      const route = presentRoute(pickup.route);
      if (!route.vehicleId) throw ruleViolation('That route has no vehicle yet');
      if (route.assigned >= route.capacity) {
        throw ruleViolation(`The vehicle is full (${route.capacity} seats)`);
      }
      const row = await tx.transportAssignment.create({
        data: {
          schoolId,
          studentId,
          routeId: route.id,
          pickupId,
          startDate: toDate(startDate),
          createdById: userId,
        },
      });
      await audit(tx, req, 'transport.student.assigned', 'transport_assignment', row, {
        after: { studentId, routeId: route.id },
      });
      return { id: row.id };
    },
    201,
  );
  const ending = { params: idParams, body: z.object({ version, endDate: isoDay }).strict() };
  send('post', '/assignments/:id/end', manage, ending, async (tx, req) => {
    const { schoolId } = req.auth;
    const { version: expected, endDate } = req.validated.body;
    const row = await tx.transportAssignment.findFirst({
      where: { schoolId, id: req.validated.params.id, ...current },
    });
    if (!row) throw notFound('Assignment');
    if (endDate < day(row.startDate)) throw ruleViolation('It ends before it starts');
    if (endDate > today()) throw ruleViolation('End it on or after its last day');
    const { count } = await tx.transportAssignment.updateMany({
      where: { schoolId, id: row.id, version: expected },
      data: { endDate: toDate(endDate), version: { increment: 1 } },
    });
    if (!count) throw stale();
    await audit(tx, req, 'transport.student.ended', 'transport_assignment', row);
    return { ended: true };
  });

  // ── Fees ───────────────────────────────────────────────────────────────────────────────────
  /** One invoice per rider for the month. Safe to run again: nobody is billed twice. */
  send('post', '/bill', bill, { body: billBody }, async (tx, req) => {
    const { schoolId, userId } = req.auth;
    const { period, academicYearId, feeCategoryId, dueDate } = req.validated.body;
    if (dueDate < today()) throw ruleViolation('The payment deadline is in the past');
    const [year, month] = period.split('-').map(Number);
    const first = new Date(Date.UTC(year, month - 1, 1));
    const last = new Date(Date.UTC(year, month, 0));
    const category = await tx.feeCategory.findFirst({
      where: { schoolId, id: feeCategoryId, archivedAt: null },
    });
    const academicYear = await tx.academicYear.findFirst({
      where: { schoolId, id: academicYearId },
    });
    if (!category || !academicYear) throw ruleViolation('Choose a fee category and a school year');
    await transportLock(tx, req);
    const [riders, charges] = await Promise.all([
      tx.transportAssignment.findMany({
        where: {
          schoolId,
          startDate: { lte: last },
          OR: [{ endDate: null }, { endDate: { gte: first } }],
          student: { archivedAt: null },
        },
        include: { route: true },
        orderBy: { startDate: 'desc' },
      }),
      tx.transportCharge.findMany({
        where: { schoolId, period },
        include: { invoice: { select: { status: true } } },
      }),
    ]);
    const currency = await currencyOf(tx, schoolId);
    const seen = new Set();
    let created = 0;
    let skipped = 0;
    for (const a of riders) {
      // A student who changed route during the month pays for the newest one only.
      if (seen.has(a.studentId)) continue;
      seen.add(a.studentId);
      const charge = charges.find((c) => c.studentId === a.studentId);
      const fee = a.route.fee.toFixed(2);
      if (fee === '0.00' || (charge && charge.invoice.status !== 'CANCELLED')) {
        skipped += 1;
        continue;
      }
      const invoice = await createInvoice(
        tx,
        { schoolId, audit: req.audit },
        {
          studentId: a.studentId,
          academicYearId,
          termId: null,
          currency,
          dueDate: toDate(dueDate),
        },
        [
          {
            lineType: 'FEE',
            feeCategoryId,
            description: `Transport ${period}: ${a.route.name}`.slice(0, 150),
            amount: fee,
          },
        ],
      );
      const data = { routeId: a.routeId, invoiceId: invoice.id };
      if (charge) {
        await tx.transportCharge.update({
          where: { schoolId_id: { schoolId, id: charge.id } },
          data: { ...data, version: { increment: 1 } },
        });
      } else {
        await tx.transportCharge.create({
          data: { schoolId, studentId: a.studentId, period, ...data },
        });
      }
      created += 1;
    }
    await audit(
      tx,
      req,
      'transport.billed',
      'transport_charge',
      { id: academicYearId },
      {
        metadata: { period, created, skipped, userId },
      },
    );
    return { period, created, skipped, currency };
  });

  // ── Vehicle maintenance ────────────────────────────────────────────────────────────────────
  const presentService = (s) => ({
    id: s.id,
    vehicleId: s.vehicleId,
    vehicle: s.vehicle.plate,
    title: s.title,
    dueOn: day(s.dueOn),
    doneOn: day(s.doneOn),
    overdue: !s.doneOn && day(s.dueOn) < today(),
    cost: s.cost?.toFixed(2) ?? null,
    note: s.note,
    version: s.version,
  });
  send('get', '/services', read, {}, async (tx, req) => {
    const rows = await tx.vehicleService.findMany({
      where: { schoolId: req.auth.schoolId },
      include: { vehicle: true },
      orderBy: [{ doneOn: { sort: 'desc', nulls: 'first' } }, { dueOn: 'asc' }],
      take: 200,
    });
    return rows.map(presentService);
  });
  const newService = async (tx, req, data) => {
    const { schoolId, userId } = req.auth;
    const vehicle = await tx.vehicle.findFirst({ where: { schoolId, id: data.vehicleId } });
    if (!vehicle) throw ruleViolation('That vehicle does not exist');
    const row = await tx.vehicleService.create({
      data: { ...data, schoolId, dueOn: toDate(data.dueOn), createdById: userId },
    });
    await audit(tx, req, 'transport.service.scheduled', 'vehicle_service', row);
    return { id: row.id };
  };
  send(
    'post',
    '/services',
    manage,
    { body: serviceBody },
    (tx, req) => newService(tx, req, req.validated.body),
    201,
  );
  send(
    'post',
    '/services/:id/done',
    manage,
    { params: idParams, body: doneBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      const { version: expected, doneOn, cost, nextDueOn } = req.validated.body;
      const row = await tx.vehicleService.findFirst({
        where: { schoolId, id: req.validated.params.id },
      });
      if (!row) throw notFound('Maintenance');
      if (row.doneOn) throw ruleViolation('Already marked done');
      if (doneOn > today()) throw ruleViolation('The date is in the future');
      const { count } = await tx.vehicleService.updateMany({
        where: { schoolId, id: row.id, version: expected },
        data: { doneOn: toDate(doneOn), cost: cost ?? null, version: { increment: 1 } },
      });
      if (!count) throw stale();
      await audit(tx, req, 'transport.service.done', 'vehicle_service', row);
      if (nextDueOn) {
        await newService(tx, req, {
          vehicleId: row.vehicleId,
          title: row.title,
          dueOn: nextDueOn,
        });
      }
      return { done: true };
    },
  );

  // A route with riders cannot be retired.
  send(
    'post',
    '/routes/:id/archive',
    manage,
    { params: idParams, body: versionBody },
    async (tx, req) => {
      const { schoolId } = req.auth;
      await transportLock(tx, req);
      const route = await loadRoute(tx, req);
      if (route.transportAssignmentRoute.length) {
        throw ruleViolation('End the students’ places first');
      }
      const { count } = await tx.transportRoute.updateMany({
        where: { schoolId, id: route.id, version: req.validated.body.version },
        data: { archivedAt: new Date(), version: { increment: 1 } },
      });
      if (!count) throw stale();
      await audit(tx, req, 'transport.route.archived', 'transport_route', route);
      return { archived: true };
    },
  );

  return router;
}
