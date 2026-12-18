// Rules shared by the Tables form (browser) and the table/floor routes
// (server), so both report the same errors for the same rows.

export const MAX_BATCH_SIZE = 100;
export const MAX_TABLE_NAME_LENGTH = 40;
export const MAX_FLOOR_NAME_LENGTH = 40;
export const MAX_LOCATION_LENGTH = 60;
export const MAX_CAPACITY = 50;
export const DEFAULT_CAPACITY = 4;
export const TABLE_STATUSES = ["available", "occupied", "reserved", "maintenance"];
export const TABLE_TYPES = ["regular", "vip", "outdoor"];

// Names keep the casing staff typed; comparisons ignore case and extra spaces.
export function normalizeName(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

export function nameKey(value) {
  return normalizeName(value).toLowerCase();
}

function validateName(value, label, maxLength) {
  const name = normalizeName(value);
  if (!name) return { error: `${label} is required` };
  if (name.length > maxLength) {
    return { error: `${label} must be ${maxLength} characters or fewer` };
  }
  return { name, key: name.toLowerCase() };
}

export const validateFloorName = (value) =>
  validateName(value, "Floor name", MAX_FLOOR_NAME_LENGTH);

export const validateTableName = (value) =>
  validateName(value, "Table name", MAX_TABLE_NAME_LENGTH);

export function validateCapacity(value) {
  if (value === undefined || value === null || value === "") {
    return { value: DEFAULT_CAPACITY };
  }
  const capacity = Number(value);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
    return { error: `Seats must be a whole number from 1 to ${MAX_CAPACITY}` };
  }
  return { value: capacity };
}

/**
 * Checks a batch of table names before anything is written. Rows are 1-based
 * so errors line up with the rows staff see in the form.
 */
export function validateBatchNames(names) {
  if (!Array.isArray(names) || names.length === 0) {
    return { rows: [], errors: [], formError: "Add at least one table name" };
  }
  if (names.length > MAX_BATCH_SIZE) {
    return {
      rows: [],
      errors: [],
      formError: `You can create up to ${MAX_BATCH_SIZE} tables at a time`,
    };
  }

  const rows = [];
  const errors = [];
  const firstRowByKey = new Map();

  names.forEach((raw, index) => {
    const row = index + 1;
    const { name, key, error } = validateTableName(raw);
    if (error) {
      errors.push({ row, message: error });
      return;
    }
    if (firstRowByKey.has(key)) {
      errors.push({ row, message: `Same name as row ${firstRowByKey.get(key)}` });
      return;
    }
    firstRowByKey.set(key, row);
    rows.push({ row, name, key });
  });

  return { rows, errors };
}
