import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { MongoClient, ObjectId } from "mongodb";
import { MongoMemoryReplSet, MongoMemoryServer } from "mongodb-memory-server";
import {
  attachFloorNames,
  createFloor,
  createTable,
  createTableBatch,
  deleteFloor,
  ensureTableIndexes,
  listFloors,
  orderTableFields,
  renameFloor,
  resolveTableRef,
  supportsTransactions,
  tableFilterForFloor,
  updateTable,
} from "../../lib/tables/floors.js";
import { MAX_BATCH_SIZE, validateBatchNames } from "../../lib/tables/validation.js";
import { getOrderTableLabel, tableLabel, tableQrUrl } from "../../lib/tables/labels.js";

const tenNames = Array.from({ length: 10 }, (_, i) => `Table ${String(i + 1).padStart(2, "0")}`);
let batchSeq = 0;
const newBatchId = () => `batch-test-${++batchSeq}-${Date.now()}`;

// Wraps the tables collection so insertMany saves the first few rows and then
// fails, like a connection dropping mid-batch.
function withFlakyInsert(db, { failRollback = false } = {}) {
  const flaky = Object.create(db);
  flaky.collection = (name) => {
    const real = db.collection(name);
    if (name !== "tables") return real;
    return new Proxy(real, {
      get(target, prop) {
        if (prop === "insertMany") {
          return async (docs, options) => {
            await target.insertMany(docs.slice(0, 3), options);
            throw new Error("simulated connection drop");
          };
        }
        if (prop === "deleteMany" && failRollback) {
          return async () => {
            throw new Error("simulated rollback failure");
          };
        }
        const value = target[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  return flaky;
}

describe("validateBatchNames", () => {
  test("trims names and flags blank, long and repeated rows by row number", () => {
    const { rows, errors } = validateBatchNames(["  Table 01 ", "", "table   01", "x".repeat(41), "Table 02"]);
    assert.deepEqual(rows.map((r) => [r.row, r.name]), [[1, "Table 01"], [5, "Table 02"]]);
    assert.deepEqual(errors, [
      { row: 2, message: "Table name is required" },
      { row: 3, message: "Same name as row 1" },
      { row: 4, message: "Table name must be 40 characters or fewer" },
    ]);
  });

  test("rejects empty and oversized batches", () => {
    assert.ok(validateBatchNames([]).formError);
    assert.ok(validateBatchNames(Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) => `T${i}`)).formError);
  });
});

describe("labels", () => {
  test("show the floor next to the table without doubling the word Table", () => {
    assert.equal(tableLabel("Table 01", "First Floor"), "First Floor · Table 01");
    assert.equal(tableLabel("T-01", null), "Table T-01");
    assert.equal(
      getOrderTableLabel({ tableId: "x", tableNumber: "Table 01", floorName: "Second Floor", customerInfo: { tableNumber: "old" } }),
      "Second Floor · Table 01"
    );
    assert.equal(getOrderTableLabel({ customerInfo: { table: "A1" } }), "Table A1");
    assert.equal(tableQrUrl("http://pos.local", "abc"), "http://pos.local/customer/menu?tableId=abc");
  });
});

describe("floors and table batches (standalone server, rollback path)", () => {
  let server;
  let client;
  let db;
  let first;
  let second;

  before(async () => {
    server = await MongoMemoryServer.create({ binary: { checkMD5: false } });
    client = await new MongoClient(server.getUri()).connect();
    db = client.db("tables_standalone_test");
    await ensureTableIndexes(db);
    // A table from before floors existed, with a printed ?table=T-01 QR.
    await db.collection("tables").insertOne({ tableNumber: "T-01", capacity: 4, status: "available" });
  });

  after(async () => {
    await client?.close();
    await server?.stop();
  });

  test("runs without transactions, so the rollback path is exercised", async () => {
    assert.equal(await supportsTransactions(db), false);
  });

  test("creates floors and rejects a duplicate name regardless of case", async () => {
    const a = await createFloor(db, "  First   Floor ");
    const b = await createFloor(db, "Second Floor");
    assert.equal(a.status, 201);
    assert.equal(a.body.floor.name, "First Floor");
    assert.equal(b.status, 201);
    first = a.body.floor;
    second = b.body.floor;

    const dup = await createFloor(db, "first floor");
    assert.equal(dup.status, 409);
    assert.equal((await createFloor(db, "   ")).status, 400);
  });

  test("saves 10 named tables to one floor in a single batch", async () => {
    const result = await createTableBatch({ client, db, floorId: String(first._id), names: tenNames, batchId: newBatchId() });
    assert.equal(result.status, 201);
    assert.equal(result.body.tables.length, 10);

    const saved = await db.collection("tables").find({ floorId: first._id }).toArray();
    assert.equal(saved.length, 10);
    assert.ok(saved.every((t) => t.floorName === undefined && String(t.floorId) === String(first._id)));
    assert.deepEqual(saved.map((t) => t.tableNumber).sort(), [...tenNames].sort());
  });

  test("allows the same name on another floor", async () => {
    const result = await createTableBatch({
      client,
      db,
      floorId: String(second._id),
      names: ["Table 01", "Table 02"],
      capacity: 6,
      batchId: newBatchId(),
    });
    assert.equal(result.status, 201);
    assert.ok(result.body.tables.every((t) => t.capacity === 6 && t.floorName === "Second Floor"));
  });

  test("rejects a name already on the floor and writes nothing", async () => {
    const before = await db.collection("tables").countDocuments();
    const result = await createTableBatch({
      client,
      db,
      floorId: String(first._id),
      names: ["Table 11", "table  01", "Table 12"],
      batchId: newBatchId(),
    });
    assert.equal(result.status, 409);
    assert.deepEqual(result.body.errors, [{ row: 2, message: '"table 01" already exists on First Floor' }]);
    assert.equal(await db.collection("tables").countDocuments(), before);
  });

  test("an invalid batch reports the exact rows and writes nothing", async () => {
    const before = await db.collection("tables").countDocuments();
    const result = await createTableBatch({
      client,
      db,
      floorId: String(second._id),
      names: ["Patio 1", "", "Patio 3", "patio 1"],
      batchId: newBatchId(),
    });
    assert.equal(result.status, 400);
    assert.deepEqual(result.body.errors.map((e) => e.row), [2, 4]);
    assert.equal(await db.collection("tables").countDocuments(), before);
  });

  test("resending the same batch returns the saved tables instead of duplicating", async () => {
    const batchId = newBatchId();
    const names = ["Bar 1", "Bar 2"];
    const firstTry = await createTableBatch({ client, db, floorId: String(second._id), names, batchId });
    const retry = await createTableBatch({ client, db, floorId: String(second._id), names, batchId });
    assert.equal(firstTry.status, 201);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.replayed, true);
    assert.equal(await db.collection("tables").countDocuments({ batchId }), 2);

    const reused = await createTableBatch({ client, db, floorId: String(second._id), names: ["Bar 9"], batchId });
    assert.equal(reused.status, 409);
  });

  test("rejects an unknown floor", async () => {
    const result = await createTableBatch({ client, db, floorId: String(new ObjectId()), names: ["X"], batchId: newBatchId() });
    assert.equal(result.status, 404);
    assert.equal(result.body.field, "floorId");
  });

  test("undoes a batch that fails part-way", async () => {
    const before = await db.collection("tables").countDocuments();
    await assert.rejects(
      createTableBatch({
        client,
        db: withFlakyInsert(db),
        floorId: String(second._id),
        names: ["Deck 1", "Deck 2", "Deck 3", "Deck 4", "Deck 5"],
        batchId: newBatchId(),
      }),
      /simulated connection drop/
    );
    assert.equal(await db.collection("tables").countDocuments(), before);
  });

  test("reports exactly which rows were saved when the undo also fails", async () => {
    const result = await createTableBatch({
      client,
      db: withFlakyInsert(db, { failRollback: true }),
      floorId: String(second._id),
      names: ["Lawn 1", "Lawn 2", "Lawn 3", "Lawn 4"],
      batchId: newBatchId(),
    });
    assert.equal(result.status, 500);
    assert.equal(result.body.partial, true);
    assert.deepEqual(result.body.savedRows.sort((a, b) => a.row - b.row), [
      { row: 1, name: "Lawn 1" },
      { row: 2, name: "Lawn 2" },
      { row: 3, name: "Lawn 3" },
    ]);
    await db.collection("tables").deleteMany({ tableNumber: /^Lawn / });
  });

  test("QR references resolve to distinct tables even when names match", async () => {
    const [onFirst] = await db.collection("tables").find({ floorId: first._id, tableNumber: "Table 01" }).toArray();
    const [onSecond] = await db.collection("tables").find({ floorId: second._id, tableNumber: "Table 01" }).toArray();

    const a = await resolveTableRef(db, { tableId: String(onFirst._id) });
    const b = await resolveTableRef(db, { tableId: String(onSecond._id) });
    assert.notEqual(String(a._id), String(b._id));
    assert.equal(a.floorName, "First Floor");
    assert.equal(b.floorName, "Second Floor");

    const legacy = await resolveTableRef(db, { table: "T-01" });
    assert.equal(legacy.tableNumber, "T-01");
    assert.equal(legacy.floorName, null);

    assert.equal(await resolveTableRef(db, { tableId: "not-an-id" }), null);
    assert.equal(await resolveTableRef(db, { tableId: String(new ObjectId()) }), null);
  });

  test("a renamed floor shows up on the next scan and on new orders", async () => {
    const [table] = await db.collection("tables").find({ floorId: second._id, tableNumber: "Table 02" }).toArray();
    const renamed = await renameFloor(db, String(second._id), "Rooftop");
    assert.equal(renamed.status, 200);
    assert.equal((await renameFloor(db, String(second._id), "first floor")).status, 409);

    assert.equal((await resolveTableRef(db, { tableId: String(table._id) })).floorName, "Rooftop");
    const fields = await orderTableFields(db, String(table._id));
    assert.equal(fields.floorName, "Rooftop");
    assert.equal(fields.tableNumber, "Table 02");
    assert.equal(String(fields.tableId), String(table._id));
    assert.deepEqual(await orderTableFields(db, "bogus"), {});

    await renameFloor(db, String(second._id), "Second Floor");
  });

  test("an unassigned table can be assigned, but not to a floor that already uses its name", async () => {
    const legacy = await db.collection("tables").findOne({ tableNumber: "T-01" });

    const keepUnassigned = await updateTable(db, String(legacy._id), { capacity: 5, floorId: "" });
    assert.equal(keepUnassigned.status, 200);
    assert.equal(keepUnassigned.body.table.floorName, null);

    const assigned = await updateTable(db, String(legacy._id), { floorId: String(first._id) });
    assert.equal(assigned.status, 200);
    assert.equal(assigned.body.table.floorName, "First Floor");

    const cannotUnassign = await updateTable(db, String(legacy._id), { floorId: "" });
    assert.equal(cannotUnassign.status, 400);

    const clash = await updateTable(db, String(legacy._id), { tableNumber: "TABLE 05" });
    assert.equal(clash.status, 409);
    assert.equal(clash.body.errors[0].field, "tableNumber");

    // The printed ?table=T-01 QR still opens the same table, now with its floor.
    const scan = await resolveTableRef(db, { table: "T-01" });
    assert.equal(String(scan._id), String(legacy._id));
    assert.equal(scan.floorName, "First Floor");
  });

  test("single-table create requires a floor and checks names per floor", async () => {
    assert.equal((await createTable(db, { tableNumber: "Solo" })).status, 400);
    const ok = await createTable(db, { tableNumber: "Solo", floorId: String(second._id), capacity: 2 });
    assert.equal(ok.status, 201);
    const dup = await createTable(db, { tableNumber: "solo", floorId: String(second._id) });
    assert.equal(dup.status, 409);
    assert.equal((await createTable(db, { tableNumber: "Solo", floorId: String(first._id) })).status, 201);
  });

  test("floor tabs list only their own tables, and orphans count as unassigned", async () => {
    const firstOnly = await db.collection("tables").find(await tableFilterForFloor(db, String(first._id))).toArray();
    assert.ok(firstOnly.length >= 10);
    assert.ok(firstOnly.every((t) => String(t.floorId) === String(first._id)));

    const empty = await createFloor(db, "Third Floor");
    const none = await db.collection("tables").find(await tableFilterForFloor(db, String(empty.body.floor._id))).toArray();
    assert.equal(none.length, 0);

    await db.collection("tables").insertOne({ tableNumber: "Ghost", floorId: new ObjectId() });
    const unassigned = await db.collection("tables").find(await tableFilterForFloor(db, "unassigned")).toArray();
    assert.deepEqual(unassigned.map((t) => t.tableNumber), ["Ghost"]);
    assert.equal((await attachFloorNames(db, unassigned))[0].floorName, null);
    assert.equal(await tableFilterForFloor(db, "nonsense"), null);

    const { floors, unassignedCount } = await listFloors(db);
    assert.equal(unassignedCount, 1);
    assert.deepEqual(floors.map((f) => f.name), ["First Floor", "Second Floor", "Third Floor"]);
    assert.equal(floors.find((f) => f.name === "Third Floor").tableCount, 0);
  });

  test("a floor with tables cannot be removed; an empty one can", async () => {
    const blocked = await deleteFloor(db, String(first._id));
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /First Floor still has \d+ tables/);
    assert.ok(await db.collection("floors").findOne({ _id: first._id }));

    const third = await db.collection("floors").findOne({ name: "Third Floor" });
    assert.equal((await deleteFloor(db, String(third._id))).status, 200);
    assert.equal(await db.collection("floors").findOne({ _id: third._id }), null);
  });
});

describe("table batches with transactions (replica set)", () => {
  let replSet;
  let client;
  let db;
  let floor;

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { checkMD5: false } });
    client = await new MongoClient(replSet.getUri()).connect();
    db = client.db("tables_replset_test");
    await ensureTableIndexes(db);
    floor = (await createFloor(db, "First Floor")).body.floor;
  });

  after(async () => {
    await client?.close();
    await replSet?.stop();
  });

  test("commits a valid batch", async () => {
    assert.equal(await supportsTransactions(db), true);
    const result = await createTableBatch({ client, db, floorId: String(floor._id), names: tenNames, batchId: newBatchId() });
    assert.equal(result.status, 201);
    assert.equal(await db.collection("tables").countDocuments({ floorId: floor._id }), 10);
  });

  test("a failure inside the transaction leaves no rows behind", async () => {
    await assert.rejects(
      createTableBatch({
        client,
        db: withFlakyInsert(db),
        floorId: String(floor._id),
        names: ["Deck 1", "Deck 2", "Deck 3", "Deck 4"],
        batchId: newBatchId(),
      }),
      /simulated connection drop/
    );
    assert.equal(await db.collection("tables").countDocuments({ tableNumber: /^Deck / }), 0);
  });
});
