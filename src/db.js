import Dexie from "dexie";

export const db = new Dexie("ledgerly");

db.version(1).stores({
  transactions: "++id, date, type, category, amount",
});
