import React, { useMemo, useState, useEffect } from "react";
import { db } from "./db.js";

const CATEGORY_SEEDS = {
  income: ["Sales", "Services", "Interest", "Other"],
  expense: [
    "Rent",
    "Supplies",
    "Payroll",
    "Marketing",
    "Utilities",
    "Travel",
    "Taxes",
    "Other",
  ],
};

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const todayISO = () => new Date().toISOString().slice(0, 10);

const toMonthValue = (value) => value.toISOString().slice(0, 7);

const toCsvCell = (value) => {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
};

const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        current += '"';
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(current);
      current = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (current.length > 0 || row.length > 0) {
        row.push(current);
        rows.push(row);
        row = [];
        current = "";
      }
      continue;
    }

    current += char;
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current);
    rows.push(row);
  }

  return rows;
};

export default function App() {
  const [form, setForm] = useState({
    type: "income",
    date: todayISO(),
    amount: "",
    category: "",
    note: "",
  });
  const [month, setMonth] = useState(toMonthValue(new Date()));
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const categories = useMemo(() => {
    return CATEGORY_SEEDS[form.type];
  }, [form.type]);

  const loadTransactions = async () => {
    setLoading(true);
    setError("");

    try {
      let collection = db.transactions;
      if (month) {
        collection = db.transactions.where("date").startsWith(month);
      }
      const rows = await collection.toArray();
      rows.sort((a, b) => {
        const dateCompare = b.date.localeCompare(a.date);
        if (dateCompare !== 0) return dateCompare;
        return b.id - a.id;
      });
      setTransactions(rows);
    } catch (err) {
      setError("Unable to load transactions. Please refresh.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTransactions();
  }, [month, refreshKey]);

  const totals = useMemo(() => {
    return transactions.reduce(
      (acc, item) => {
        if (item.type === "income") {
          acc.income += item.amount;
          acc.countIncome += 1;
        } else {
          acc.expense += item.amount;
          acc.countExpense += 1;
        }
        acc.net = acc.income - acc.expense;
        return acc;
      },
      { income: 0, expense: 0, net: 0, countIncome: 0, countExpense: 0 }
    );
  }, [transactions]);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const amount = Number.parseFloat(form.amount);
    if (!form.date) {
      setError("Please choose a date.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Amount must be a positive number.");
      return;
    }

    const trimmedCategory = form.category.trim();
    const categoryValue =
      trimmedCategory || (form.type === "income" ? "Income" : "Expense");

    await db.transactions.add({
      type: form.type,
      date: form.date,
      amount,
      category: categoryValue,
      note: form.note.trim(),
    });

    setForm((prev) => ({
      ...prev,
      amount: "",
      category: "",
      note: "",
      date: todayISO(),
    }));
    setRefreshKey((value) => value + 1);
  };

  const handleDelete = async (id) => {
    const confirmed = window.confirm("Delete this transaction?");
    if (!confirmed) return;
    await db.transactions.delete(id);
    setRefreshKey((value) => value + 1);
  };

  const handleExport = async () => {
    const rows = await db.transactions.toArray();
    rows.sort((a, b) => a.date.localeCompare(b.date));
    const header = ["type", "date", "amount", "category", "note"];
    const csv = [
      header.map(toCsvCell).join(","),
      ...rows.map((row) =>
        [row.type, row.date, row.amount, row.category, row.note]
          .map(toCsvCell)
          .join(",")
      ),
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ledgerly-${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const rows = parseCsv(text);
    if (rows.length <= 1) return;

    const [header, ...data] = rows;
    const headerMap = header.map((cell) => cell.trim().toLowerCase());
    const typeIndex = headerMap.indexOf("type");
    const dateIndex = headerMap.indexOf("date");
    const amountIndex = headerMap.indexOf("amount");
    const categoryIndex = headerMap.indexOf("category");
    const noteIndex = headerMap.indexOf("note");

    const imported = [];
    for (const row of data) {
      const type = row[typeIndex] || "expense";
      const date = row[dateIndex] || todayISO();
      const amount = Number.parseFloat(row[amountIndex] || "0");
      if (!Number.isFinite(amount) || amount <= 0) continue;

      imported.push({
        type: type === "income" ? "income" : "expense",
        date,
        amount,
        category: row[categoryIndex] || "Other",
        note: row[noteIndex] || "",
      });
    }

    if (imported.length) {
      await db.transactions.bulkAdd(imported);
      setRefreshKey((value) => value + 1);
    }

    event.target.value = "";
  };

  return (
    <div className="page">
      <header className="hero">
        <div>
          <p className="eyebrow">Local-first finance</p>
          <h1>Ledgerly</h1>
          <p className="subtitle">
            Track income and expenses in seconds. Everything stays on your
            device.
          </p>
        </div>
        <div className="hero-actions">
          <div className="month-picker">
            <label htmlFor="month">Month</label>
            <input
              id="month"
              type="month"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
            />
          </div>
          <button className="ghost" type="button" onClick={handleExport}>
            Export CSV
          </button>
          <label className="ghost file-button">
            Import CSV
            <input type="file" accept=".csv" onChange={handleImport} />
          </label>
        </div>
      </header>

      <section className="summary">
        <div className="card stat">
          <p>Income</p>
          <h2>{currencyFormatter.format(totals.income)}</h2>
          <span className="pill positive">+{totals.countIncome} items</span>
        </div>
        <div className="card stat">
          <p>Expenses</p>
          <h2>{currencyFormatter.format(totals.expense)}</h2>
          <span className="pill negative">-{totals.countExpense} items</span>
        </div>
        <div className="card stat">
          <p>Net</p>
          <h2
            className={totals.net >= 0 ? "positive-text" : "negative-text"}
          >
            {currencyFormatter.format(totals.net)}
          </h2>
          <span className="pill neutral">
            {totals.countIncome + totals.countExpense} total
          </span>
        </div>
      </section>

      <main className="grid">
        <section className="card form-card">
          <h3>Add transaction</h3>
          <form onSubmit={handleSubmit}>
            <div className="field-row">
              <label>
                Type
                <select name="type" value={form.type} onChange={handleChange}>
                  <option value="income">Income</option>
                  <option value="expense">Expense</option>
                </select>
              </label>
              <label>
                Date
                <input
                  name="date"
                  type="date"
                  value={form.date}
                  onChange={handleChange}
                />
              </label>
            </div>
            <div className="field-row">
              <label>
                Amount
                <input
                  name="amount"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={form.amount}
                  onChange={handleChange}
                />
              </label>
              <label>
                Category
                <input
                  name="category"
                  list="categories"
                  placeholder="Select or type"
                  value={form.category}
                  onChange={handleChange}
                />
                <datalist id="categories">
                  {categories.map((category) => (
                    <option value={category} key={category} />
                  ))}
                </datalist>
              </label>
            </div>
            <label>
              Notes
              <input
                name="note"
                type="text"
                placeholder="Optional details"
                value={form.note}
                onChange={handleChange}
              />
            </label>
            {error ? <p className="error">{error}</p> : null}
            <button className="primary" type="submit">
              Add transaction
            </button>
          </form>
        </section>

        <section className="card list-card">
          <div className="list-header">
            <h3>Transactions</h3>
            <p>
              {month
                ? `Showing ${month}`
                : "Showing all transactions"}
            </p>
          </div>
          {loading ? (
            <p className="muted">Loading...</p>
          ) : transactions.length === 0 ? (
            <p className="muted">No transactions yet. Add the first one.</p>
          ) : (
            <div className="table">
              {transactions.map((item) => (
                <div className="row" key={item.id}>
                  <div>
                    <p className="row-title">{item.category}</p>
                    <p className="row-sub">
                      {item.date}
                      {item.note ? ` • ${item.note}` : ""}
                    </p>
                  </div>
                  <div className="row-meta">
                    <span
                      className={`badge ${
                        item.type === "income" ? "positive" : "negative"
                      }`}
                    >
                      {item.type}
                    </span>
                    <strong
                      className={
                        item.type === "income"
                          ? "positive-text"
                          : "negative-text"
                      }
                    >
                      {currencyFormatter.format(item.amount)}
                    </strong>
                    <button
                      className="ghost small"
                      type="button"
                      onClick={() => handleDelete(item.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="footer">
        <p>
          Everything is stored locally in your browser. Export CSV for backups.
        </p>
      </footer>
    </div>
  );
}
