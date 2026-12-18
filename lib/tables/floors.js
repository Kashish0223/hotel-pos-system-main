import { ObjectId } from "mongodb";
import {
  DEFAULT_CAPACITY,
  MAX_LOCATION_LENGTH,
  TABLE_STATUSES,
  TABLE_TYPES,
  nameKey,
  normalizeName,
  validateBatchNames,
  validateCapacity,
  validateFloorName,
  validateTableName,
} from "./validation.js";

// Server-side rules for floors and tables. Every function takes the db (and
// client where a session is needed) so the same code runs in route handlers
// and in tests against a throwaway MongoDB.

export { TABLE_STATUSES } from "./validation.js";

const BATCH_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export function toObjectId(value) {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && /^[a-f\d]{24}$/i.test(value)) {
    return new ObjectId(value);
  }
  return null;
}

const indexSetup = new Map();

/**
 * Unique indexes back up the duplicate checks when two requests race. The
 * partial filter leaves tables created before floors existed untouched.
 */
export function ensureTableIndexes(db) {
  if (!indexSetup.has(db.databaseName)) {
    const ready = Promise.all([
      db.collection("floors").createIndex(
        { nameKey: 1 },
        { unique: true, name: "floor_name_unique" }
      ),
      db.collection("tables").createIndex(
        { floorId: 1, nameKey: 1 },
        {
          unique: true,
          name: "table_name_per_floor_unique",
          partialFilterExpression: {
            floorId: { $exists: true },
            nameKey: { $exists: true },
          },
        }
      ),
      db.collection("tables").createIndex(
        { batchId: 1 },
        { name: "table_batch", sparse: true }
      ),
    ]).catch((error) => {
      indexSetup.delete(db.databaseName);
      console.error("Floor/table index setup failed:", error.message);
    });
    indexSetup.set(db.databaseName, ready);
  }
  return indexSetup.get(db.databaseName);
}

export async function supportsTransactions(db) {
  try {
    const hello = await db.admin().command({ hello: 1 });
    return Boolean(hello.setName || hello.msg === "isdbgrid");
  } catch {
    return false;
  }
}

const isDuplicateKeyError = (error) =>
  error?.code === 11000 ||
  error?.writeErrors?.some?.((e) => e.code === 11000) ||
  /E11000/.test(error?.message || "");

// ---------------------------------------------------------------------------
// Floors
// ---------------------------------------------------------------------------

export async function listFloors(db) {
  const [floors, counts] = await Promise.all([
    db.collection("floors").find({}).sort({ sortOrder: 1, createdAt: 1 }).toArray(),
    db
      .collection("tables")
      .aggregate([{ $group: { _id: "$floorId", count: { $sum: 1 } } }])
      .toArray(),
  ]);

  const known = new Set(floors.map((f) => String(f._id)));
  const countByFloor = new Map();
  let unassignedCount = 0;
  for (const { _id, count } of counts) {
    if (_id && known.has(String(_id))) countByFloor.set(String(_id), count);
    else unassignedCount += count;
  }

  return {
    floors: floors.map((f) => ({
      _id: f._id,
      name: f.name,
      sortOrder: f.sortOrder,
      tableCount: countByFloor.get(String(f._id)) || 0,
    })),
    unassignedCount,
  };
}

export async function createFloor(db, rawName, createdBy) {
  const { name, key, error } = validateFloorName(rawName);
  if (error) return { status: 400, body: { error, field: "name" } };

  const floors = db.collection("floors");
  const existing = await floors.findOne({ nameKey: key });
  if (existing) {
    return {
      status: 409,
      body: { error: `A floor named "${existing.name}" already exists`, field: "name" },
    };
  }

  const [last] = await floors.find({}).sort({ sortOrder: -1 }).limit(1).toArray();
  const now = new Date();
  const doc = {
    name,
    nameKey: key,
    sortOrder: (last?.sortOrder ?? 0) + 1,
    createdBy: createdBy || null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const { insertedId } = await floors.insertOne(doc);
    return { status: 201, body: { floor: { _id: insertedId, name, sortOrder: doc.sortOrder, tableCount: 0 } } };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      return { status: 409, body: { error: `A floor named "${name}" already exists`, field: "name" } };
    }
    throw err;
  }
}

export async function renameFloor(db, id, rawName) {
  const floorId = toObjectId(id);
  if (!floorId) return { status: 400, body: { error: "Invalid floor id" } };

  const { name, key, error } = validateFloorName(rawName);
  if (error) return { status: 400, body: { error, field: "name" } };

  const floors = db.collection("floors");
  const floor = await floors.findOne({ _id: floorId });
  if (!floor) return { status: 404, body: { error: "Floor not found" } };

  const clash = await floors.findOne({ nameKey: key, _id: { $ne: floorId } });
  if (clash) {
    return {
      status: 409,
      body: { error: `A floor named "${clash.name}" already exists`, field: "name" },
    };
  }

  try {
    await floors.updateOne(
      { _id: floorId },
      { $set: { name, nameKey: key, updatedAt: new Date() } }
    );
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      return { status: 409, body: { error: `A floor named "${name}" already exists`, field: "name" } };
    }
    throw err;
  }
  return { status: 200, body: { floor: { _id: floorId, name, sortOrder: floor.sortOrder } } };
}

const occupiedFloorMessage = (floor, count) =>
  `${floor.name} still has ${count} table${count === 1 ? "" : "s"}. ` +
  "Move them to another floor or delete them before removing this floor.";

export async function deleteFloor(db, id) {
  const floorId = toObjectId(id);
  if (!floorId) return { status: 400, body: { error: "Invalid floor id" } };

  const floors = db.collection("floors");
  const tables = db.collection("tables");
  const floor = await floors.findOne({ _id: floorId });
  if (!floor) return { status: 404, body: { error: "Floor not found" } };

  const tableCount = await tables.countDocuments({ floorId });
  if (tableCount > 0) {
    return { status: 409, body: { error: occupiedFloorMessage(floor, tableCount), tableCount } };
  }

  await floors.deleteOne({ _id: floorId });

  // A table saved to this floor between the count and the delete would be
  // stranded, so put the floor back if that happened.
  const lateCount = await tables.countDocuments({ floorId });
  if (lateCount > 0) {
    await floors.insertOne(floor).catch(() => {});
    return { status: 409, body: { error: occupiedFloorMessage(floor, lateCount), tableCount: lateCount } };
  }

  return { status: 200, body: { success: true } };
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/**
 * Mongo filter for one tab of the Tables screen. Tables whose floor no longer
 * exists are treated as unassigned so they never disappear from the list.
 * Returns null for an unrecognised floor value.
 */
export async function tableFilterForFloor(db, floor) {
  if (!floor || floor === "all") return {};
  if (floor === "unassigned") {
    const floorIds = await db.collection("floors").distinct("_id");
    return { floorId: { $nin: floorIds } };
  }
  const floorId = toObjectId(floor);
  return floorId ? { floorId } : null;
}

export async function attachFloorNames(db, tables) {
  const ids = [...new Set(tables.filter((t) => t.floorId).map((t) => String(t.floorId)))];
  const floors = ids.length
    ? await db
        .collection("floors")
        .find({ _id: { $in: ids.map((id) => new ObjectId(id)) } }, { projection: { name: 1 } })
        .toArray()
    : [];
  const nameById = new Map(floors.map((f) => [String(f._id), f.name]));
  return tables.map((t) => ({
    ...t,
    floorName: (t.floorId && nameById.get(String(t.floorId))) || null,
  }));
}

async function findTakenNames(db, floorId, rows, excludeId) {
  if (rows.length === 0) return [];
  const query = {
    floorId,
    $or: [
      { nameKey: { $in: rows.map((r) => r.key) } },
      { tableNumber: { $in: rows.map((r) => r.name) } },
    ],
  };
  if (excludeId) query._id = { $ne: excludeId };
  const taken = await db
    .collection("tables")
    .find(query, { projection: { tableNumber: 1, nameKey: 1 } })
    .toArray();
  const takenKeys = new Set(taken.map((t) => t.nameKey || nameKey(t.tableNumber)));
  return rows.filter((r) => takenKeys.has(r.key));
}

async function findFloor(db, floorId) {
  return floorId ? db.collection("floors").findOne({ _id: floorId }) : null;
}

function sameKeys(a, b) {
  if (a.length !== b.length) return false;
  const sortedB = [...b].sort();
  return [...a].sort().every((key, i) => key === sortedB[i]);
}

/**
 * Creates every table in the batch or none of them. Uses a transaction when
 * the server supports one; otherwise inserts and deletes this request's rows
 * if the insert fails part-way. Re-sending the same batchId returns the tables
 * already created instead of making duplicates.
 */
export async function createTableBatch({ client, db, floorId, names, capacity, batchId, createdBy }) {
  const floorObjectId = toObjectId(floorId);
  if (!floorObjectId) {
    return { status: 400, body: { error: "Select a floor", field: "floorId" } };
  }
  if (typeof batchId !== "string" || !BATCH_ID_PATTERN.test(batchId)) {
    return { status: 400, body: { error: "Missing or invalid batch id" } };
  }
  const seats = validateCapacity(capacity);
  if (seats.error) return { status: 400, body: { error: seats.error, field: "capacity" } };

  const { rows, errors, formError } = validateBatchNames(names);
  if (formError) return { status: 400, body: { error: formError, field: "names" } };
  if (errors.length > 0) {
    return { status: 400, body: { error: "Fix the highlighted rows. Nothing was saved.", errors } };
  }

  const floor = await findFloor(db, floorObjectId);
  if (!floor) {
    return {
      status: 404,
      body: { error: "That floor no longer exists. Pick another floor.", field: "floorId" },
    };
  }

  const tables = db.collection("tables");
  const replay = await replayBatch(db, batchId, floor, rows);
  if (replay) return replay;

  const taken = await findTakenNames(db, floorObjectId, rows);
  if (taken.length > 0) {
    return {
      status: 409,
      body: {
        error: `Some names are already used on ${floor.name}. Nothing was saved.`,
        errors: taken.map((r) => ({ row: r.row, message: `"${r.name}" already exists on ${floor.name}` })),
      },
    };
  }

  const now = new Date();
  const docs = rows.map((r, index) => ({
    _id: new ObjectId(),
    tableNumber: r.name,
    nameKey: r.key,
    floorId: floorObjectId,
    capacity: seats.value,
    status: "available",
    type: "regular",
    batchId,
    batchIndex: index,
    createdBy: createdBy || null,
    createdAt: now,
    updatedAt: now,
  }));

  try {
    if (client && (await supportsTransactions(db))) {
      const session = client.startSession();
      try {
        await session.withTransaction(() => tables.insertMany(docs, { session }));
      } finally {
        await session.endSession();
      }
    } else {
      await insertAllOrNothing(tables, docs);
    }
  } catch (err) {
    if (err.savedRows) {
      return {
        status: 500,
        body: {
          error: "The batch was only partly saved and could not be undone. Check the rows listed below.",
          partial: true,
          savedRows: err.savedRows,
        },
      };
    }
    if (isDuplicateKeyError(err)) {
      // Most likely a double-submit of this same batch that won the race.
      const raced = await replayBatch(db, batchId, floor, rows);
      if (raced) return raced;
      const nowTaken = await findTakenNames(db, floorObjectId, rows);
      return {
        status: 409,
        body: {
          error: `Some names were just taken on ${floor.name}. Nothing was saved.`,
          errors: nowTaken.map((r) => ({ row: r.row, message: `"${r.name}" already exists on ${floor.name}` })),
        },
      };
    }
    throw err;
  }

  return {
    status: 201,
    body: {
      floor: { _id: floor._id, name: floor.name },
      tables: docs.map((d) => ({ ...d, floorName: floor.name })),
    },
  };
}

async function replayBatch(db, batchId, floor, rows) {
  const existing = await db.collection("tables").find({ batchId }).sort({ batchIndex: 1 }).toArray();
  if (existing.length === 0) return null;

  const matches =
    existing.every((t) => String(t.floorId) === String(floor._id)) &&
    sameKeys(existing.map((t) => t.nameKey), rows.map((r) => r.key));
  if (!matches) {
    return {
      status: 409,
      body: { error: "This batch was already submitted with different details. Reopen the form and try again." },
    };
  }
  return {
    status: 200,
    body: {
      replayed: true,
      floor: { _id: floor._id, name: floor.name },
      tables: existing.map((t) => ({ ...t, floorName: floor.name })),
    },
  };
}

async function insertAllOrNothing(collection, docs) {
  try {
    await collection.insertMany(docs, { ordered: true });
  } catch (err) {
    // Remove only what this request inserted; ids were assigned up front.
    const ids = docs.map((d) => d._id);
    try {
      await collection.deleteMany({ _id: { $in: ids } });
    } catch {
      const saved = await collection
        .find({ _id: { $in: ids } }, { projection: { tableNumber: 1, batchIndex: 1 } })
        .toArray()
        .catch(() => []);
      err.savedRows = saved.map((t) => ({ row: t.batchIndex + 1, name: t.tableNumber }));
    }
    throw err;
  }
}

function pickTableFields(input) {
  const set = {};
  const errors = [];

  if (input.tableNumber !== undefined) {
    const { name, key, error } = validateTableName(input.tableNumber);
    if (error) errors.push({ field: "tableNumber", message: error });
    else Object.assign(set, { tableNumber: name, nameKey: key });
  }
  if (input.capacity !== undefined) {
    const { value, error } = validateCapacity(input.capacity);
    if (error) errors.push({ field: "capacity", message: error });
    else set.capacity = value;
  }
  if (input.status !== undefined) {
    if (!TABLE_STATUSES.includes(input.status)) errors.push({ field: "status", message: "Pick a valid status" });
    else set.status = input.status;
  }
  if (input.type !== undefined) {
    if (!TABLE_TYPES.includes(input.type)) errors.push({ field: "type", message: "Pick a valid table type" });
    else set.type = input.type;
  }
  if (input.location !== undefined) {
    const location = normalizeName(input.location);
    if (location.length > MAX_LOCATION_LENGTH) {
      errors.push({ field: "location", message: `Location must be ${MAX_LOCATION_LENGTH} characters or fewer` });
    } else set.location = location;
  }
  return { set, errors };
}

const nameTakenResponse = (name, floor) => ({
  status: 409,
  body: {
    error: `"${name}" already exists on ${floor.name}`,
    errors: [{ field: "tableNumber", message: `"${name}" already exists on ${floor.name}` }],
  },
});

const validationResponse = (errors) => ({
  status: 400,
  body: { error: errors[0].message, errors },
});

/** The single-table form. New tables always belong to a floor. */
export async function createTable(db, input, createdBy) {
  const { set, errors } = pickTableFields({
    ...input,
    tableNumber: input.tableNumber ?? "",
    capacity: input.capacity ?? DEFAULT_CAPACITY,
  });

  const floorId = toObjectId(input.floorId);
  if (!floorId) errors.unshift({ field: "floorId", message: "Select a floor" });
  if (errors.length > 0) return validationResponse(errors);

  const floor = await findFloor(db, floorId);
  if (!floor) return validationResponse([{ field: "floorId", message: "That floor no longer exists" }]);

  const taken = await findTakenNames(db, floorId, [{ name: set.tableNumber, key: set.nameKey }]);
  if (taken.length > 0) return nameTakenResponse(set.tableNumber, floor);

  const now = new Date();
  const doc = {
    status: "available",
    type: "regular",
    ...set,
    floorId,
    createdBy: createdBy || null,
    createdAt: now,
    updatedAt: now,
  };
  try {
    const { insertedId } = await db.collection("tables").insertOne(doc);
    return { status: 201, body: { success: true, id: insertedId, table: { ...doc, _id: insertedId, floorName: floor.name } } };
  } catch (err) {
    if (isDuplicateKeyError(err)) return nameTakenResponse(set.tableNumber, floor);
    throw err;
  }
}

/**
 * Edits one table. An unassigned table may stay unassigned; a table that is on
 * a floor can move to another floor but cannot be left without one.
 */
export async function updateTable(db, id, input) {
  const tableId = toObjectId(id);
  if (!tableId) return { status: 400, body: { error: "Invalid table id" } };

  const current = await db.collection("tables").findOne({ _id: tableId });
  if (!current) return { status: 404, body: { error: "Table not found" } };

  const { set, errors } = pickTableFields(input);
  const currentFloor = await findFloor(db, current.floorId);
  let floor = currentFloor;

  if (input.floorId !== undefined) {
    if (input.floorId) {
      const floorId = toObjectId(input.floorId);
      floor = await findFloor(db, floorId);
      if (!floor) errors.unshift({ field: "floorId", message: "That floor no longer exists" });
      else set.floorId = floor._id;
    } else if (currentFloor) {
      errors.unshift({ field: "floorId", message: "Select a floor" });
    }
  }
  if (errors.length > 0) return validationResponse(errors);

  const finalName = set.tableNumber ?? current.tableNumber;
  set.nameKey = nameKey(finalName);

  if (floor) {
    const taken = await findTakenNames(db, floor._id, [{ name: finalName, key: set.nameKey }], tableId);
    if (taken.length > 0) return nameTakenResponse(finalName, floor);
  }

  try {
    await db.collection("tables").updateOne({ _id: tableId }, { $set: { ...set, updatedAt: new Date() } });
  } catch (err) {
    if (isDuplicateKeyError(err) && floor) return nameTakenResponse(finalName, floor);
    throw err;
  }

  const updated = await db.collection("tables").findOne({ _id: tableId });
  return { status: 200, body: { success: true, table: { ...updated, floorName: floor?.name || null } } };
}

// ---------------------------------------------------------------------------
// QR scans and orders
// ---------------------------------------------------------------------------

/**
 * Finds the table behind a QR scan. New labels carry the table id; labels
 * printed before floors existed carry the table name, and since names can now
 * repeat across floors, the oldest table with that name wins.
 */
export async function resolveTableRef(db, { tableId, table } = {}) {
  const projection = { tableNumber: 1, floorId: 1, status: 1 };
  let doc = null;

  if (tableId) {
    const id = toObjectId(tableId);
    if (!id) return null;
    doc = await db.collection("tables").findOne({ _id: id }, { projection });
  } else if (typeof table === "string" && table.trim()) {
    [doc] = await db
      .collection("tables")
      .find({ tableNumber: table.trim() }, { projection })
      .sort({ _id: 1 })
      .limit(1)
      .toArray();
  }
  if (!doc) return null;

  const floor = await findFloor(db, doc.floorId);
  return {
    _id: doc._id,
    tableNumber: doc.tableNumber,
    status: doc.status || "available",
    floorId: floor?._id || null,
    floorName: floor?.name || null,
  };
}

/** Fields stored on an order so staff views show the scanned table and floor. */
export async function orderTableFields(db, tableId) {
  if (!tableId) return {};
  const table = await resolveTableRef(db, { tableId });
  if (!table) return {};
  return {
    tableId: table._id,
    tableNumber: table.tableNumber,
    floorId: table.floorId,
    floorName: table.floorName,
  };
}
