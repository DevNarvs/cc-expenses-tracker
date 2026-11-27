"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const currencySelect = $("#currency");
const connectionPanel = $("#connection-panel");
const loginForm = $("#login-form");
const importDialog = $("#import-dialog");
const importForm = $("#import-form");
const cycleView = $("#cycle-view");
const cycleDialog = $("#cycle-dialog");
const cycleForm = $("#cycle-form");
const cycleFields = cycleForm.elements;
const expenseDialog = $("#expense-dialog");
const reimbursementDialog = $("#reimbursement-dialog");
const deleteDialog = $("#delete-dialog");
const expenseForm = $("#expense-form");
const reimbursementForm = $("#reimbursement-form");
const fields = expenseForm.elements;
const reimbursementAmount = reimbursementForm.elements.amount;
const filterButtons = Array.from(document.querySelectorAll("[data-filter]"));
const locale = "en-PH";
const dateFormat = new Intl.DateTimeFormat(locale, {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
});
const manilaDate = new Intl.DateTimeFormat(locale, {
  day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Manila"
});
let state = { currency: "PHP", expenses: [], cycles: [] };
let revision = "";
let saving = false;
let activeId = null;
let editingCycleId = null;
let selectedCycle = "all";
let filter = "all";

async function trackerRequest(action, data) {
  const path = "/api/tracker" + (action ? "?action=" + action : "");
  const options = data === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  };
  const response = await fetch(path, options);
  const result = await response.json();
  return { status: response.status, result };
}

function showConnection(message, action) {
  $("#tracker").hidden = true;
  connectionPanel.hidden = false;
  $("#connection-message").textContent = message;
  loginForm.hidden = action !== "login";
  $("#reconnect").hidden = action !== "retry";
}

async function connect() {
  showConnection("Connecting to Google Sheets…");
  try {
    const { status, result } = await trackerRequest();
    if (status === 401) {
      showConnection("Sign in to view your expenses.", "login");
    } else if (status === 200) {
      state = result.state;
      revision = result.revision;
      reconcileCycle();
      render();
      connectionPanel.hidden = true;
      $("#tracker").hidden = false;
    } else {
      showConnection(result.error, "retry");
    }
  } catch {
    showConnection("Could not load your expenses.", "retry");
  }
}

async function save(next, dialog) {
  if (saving) return false;
  saving = true;
  const submit = dialog?.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  let message;
  try {
    const { status, result } = await trackerRequest(null, { state: next, revision });
    if (status === 200) {
      state = result.state;
      revision = result.revision;
      dialog?.close();
      announce("");
      render();
      return true;
    }
    if (status === 409) {
      state = result.state;
      revision = result.revision;
      dialog?.close();
      reconcileCycle();
      render();
      announce("Another device updated the tracker. Review the latest entries and try again.");
      return false;
    }
    if (status === 401) {
      dialog?.close();
      showConnection("Sign in again to save changes.", "login");
      return false;
    }
    message = result.error;
  } catch {
    message = "The save could not be confirmed. Reload the tracker to check the latest entries.";
  } finally {
    saving = false;
    if (submit) submit.disabled = false;
  }
  if (dialog?.open) showError(dialog, message);
  else announce(message);
  return false;
}

function announce(message) {
  const notice = $("#notice");
  notice.textContent = message;
  notice.hidden = !message;
}

function showError(dialog, message) {
  const error = $(".form-error", dialog);
  error.textContent = message;
  error.hidden = !message;
}

function readAmount(field) {
  return field.value === "" ? 0 : Math.round(field.valueAsNumber * 100);
}

function inputAmount(cents) {
  return (cents / 100).toFixed(2);
}

function remaining(expense) {
  return expense.amount - expense.received;
}

function todayInManila() {
  const parts = Object.fromEntries(manilaDate.formatToParts(new Date()).map(part => [part.type, part.value]));
  return [parts.year, parts.month, parts.day].join("-");
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36);
}

function cycleOf(expense) {
  return expense.cycleId ?? "unassigned";
}

function reconcileCycle() {
  if (selectedCycle !== "unassigned" && !state.cycles.some(cycle => cycle.id === selectedCycle)) {
    selectedCycle = "all";
  }
}

function cycleLabel(cycle) {
  const dates = dateFormat.formatRange(Date.parse(cycle.start), Date.parse(cycle.end));
  return cycle.card + " · " + dates;
}

function renderCycleOptions(select, value, includeAll = false) {
  const cycles = state.cycles.slice().sort((left, right) =>
    right.end.localeCompare(left.end) || left.card.localeCompare(right.card, locale)
  );
  const options = [new Option("Unassigned", "unassigned")];
  if (includeAll) options.unshift(new Option("All cycles", "all"));
  for (const cycle of cycles) options.push(new Option(cycleLabel(cycle), cycle.id));
  select.replaceChildren(...options);
  select.value = value;
}

function showExpense(expense) {
  if (filter === "open") return remaining(expense) > 0;
  if (filter === "settled") return remaining(expense) === 0;
  return true;
}

function countNote(count, noun, suffix = "") {
  return count + " " + noun + (count === 1 ? "" : "s") + suffix;
}

function render() {
  const currentCycle = state.cycles.find(cycle => cycle.id === selectedCycle);
  const expenses = selectedCycle === "all"
    ? state.expenses
    : state.expenses.filter(expense => cycleOf(expense) === selectedCycle);
  const money = new Intl.NumberFormat(locale, {
    style: "currency", currency: state.currency
  });
  const format = cents => money.format(cents / 100);
  let total = 0;
  let received = 0;
  let open = 0;
  for (const expense of expenses) {
    total += expense.amount;
    received += expense.received;
    if (remaining(expense) > 0) open++;
  }

  renderCycleOptions(cycleView, selectedCycle, true);
  $("#edit-cycle").hidden = !currentCycle;
  currencySelect.value = state.currency;
  $("#owed").textContent = format(total - received);
  $("#owed-note").textContent = countNote(open, "expense", " outstanding");
  $("#received").textContent = format(received);
  $("#received-note").textContent = countNote(expenses.length - open, "expense", " fully reimbursed");
  $("#total").textContent = format(total);
  $("#total-note").textContent = countNote(expenses.length, "expense", " logged");

  $("#filters").hidden = expenses.length === 0;
  for (const button of filterButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
  }
  const shown = expenses.filter(showExpense).sort((left, right) => right.date.localeCompare(left.date));
  $("#empty").hidden = shown.length > 0;
  $("#empty-add").hidden = expenses.length > 0;
  if (expenses.length === 0) {
    if (currentCycle) {
      $("#empty-title").textContent = "No expenses in this cycle";
      $("#empty-description").textContent = "Add an expense here or assign one from the All cycles view.";
    } else if (selectedCycle === "unassigned" && state.expenses.length > 0) {
      $("#empty-title").textContent = "No unassigned expenses";
      $("#empty-description").textContent = "Every logged expense belongs to a statement cycle.";
      $("#empty-add").hidden = true;
    } else {
      $("#empty-title").textContent = "Add your first expense";
      $("#empty-description").textContent = "Start with an item you put on your card for someone else.";
    }
  } else if (shown.length === 0) {
    $("#empty-title").textContent = filter === "open" ? "No outstanding expenses" : "No fully reimbursed expenses";
    $("#empty-description").textContent = filter === "open"
      ? "Every logged expense has been reimbursed."
      : "Fully reimbursed expenses will appear here.";
  }

  const list = $("#expenses");
  list.replaceChildren();
  for (const expense of shown) {
    const fragment = $("#expense-template").content.cloneNode(true);
    const row = $("li", fragment);
    const due = remaining(expense);
    row.dataset.id = expense.id;
    $("h3", row).textContent = expense.description;
    $(".payer", row).textContent = expense.payer;
    $(".separator", row).hidden = !expense.payer;
    const date = $("time", row);
    date.dateTime = expense.date;
    date.textContent = dateFormat.format(Date.parse(expense.date));
    const cycleNote = $(".item-cycle", row);
    if (selectedCycle === "all" && state.cycles.length > 0) {
      const cycle = state.cycles.find(item => item.id === expense.cycleId);
      cycleNote.textContent = cycle ? cycleLabel(cycle) : "Unassigned";
      cycleNote.hidden = false;
    }
    $(".expense-amount", row).textContent = format(expense.amount);
    $(".expense-received", row).textContent = format(expense.received);
    $(".expense-owed", row).textContent = format(due);
    const badge = $(".badge", row);
    if (due === 0) {
      badge.textContent = "Reimbursed";
      badge.dataset.tone = "settled";
    } else if (expense.received > 0) {
      badge.textContent = "Partially reimbursed";
      badge.dataset.tone = "partial";
    } else {
      badge.textContent = "Outstanding";
    }
    $(".reimburse", row).hidden = due === 0;
    $(".reimburse", row).addEventListener("click", () => openReimbursement(expense, format(due)));
    for (const [selector, label, action] of [
      [".edit", "Edit", openExpense], [".remove", "Remove", openDelete]
    ]) {
      const button = $(selector, row);
      button.setAttribute("aria-label", label + " " + expense.description);
      button.addEventListener("click", () => action(expense));
    }
    list.append(fragment);
  }
}

function openCycle(cycle) {
  editingCycleId = cycle?.id ?? null;
  cycleForm.reset();
  cycleFields.card.setCustomValidity("");
  cycleFields.end.setCustomValidity("");
  showError(cycleDialog, "");
  $("#cycle-title").textContent = cycle ? "Edit statement cycle" : "New statement cycle";
  const currentCycle = state.cycles.find(item => item.id === selectedCycle);
  cycleFields.card.value = cycle?.card ?? currentCycle?.card ?? "";
  cycleFields.start.value = cycle?.start ?? "";
  cycleFields.end.value = cycle?.end ?? "";
  cycleDialog.showModal();
  (cycleFields.card.value ? cycleFields.start : cycleFields.card).focus();
}

function openExpense(expense) {
  activeId = expense?.id ?? null;
  expenseForm.reset();
  fields.description.setCustomValidity("");
  fields.received.setCustomValidity("");
  showError(expenseDialog, "");
  $("#expense-title").textContent = expense ? "Edit expense" : "Add expense";
  fields.date.value = expense?.date ?? todayInManila();
  $("#expense-cycle-field").hidden = state.cycles.length === 0;
  const cycle = expense ? cycleOf(expense) : selectedCycle;
  renderCycleOptions(fields.cycle, cycle === "all" ? "unassigned" : cycle);
  if (expense) {
    fields.description.value = expense.description;
    fields.payer.value = expense.payer;
    fields.amount.value = inputAmount(expense.amount);
    fields.received.value = expense.received ? inputAmount(expense.received) : "";
  }
  expenseDialog.showModal();
  fields.description.focus();
}

function openReimbursement(expense, dueLabel) {
  activeId = expense.id;
  reimbursementForm.reset();
  const due = inputAmount(remaining(expense));
  reimbursementAmount.max = due;
  reimbursementAmount.value = due;
  $("#reimbursement-detail").textContent = expense.description + " · " + dueLabel + " still owed";
  showError(reimbursementDialog, "");
  reimbursementDialog.showModal();
  reimbursementAmount.focus();
  reimbursementAmount.select();
}

function openDelete(expense) {
  activeId = expense.id;
  $("#delete-detail").textContent = "Remove “" + expense.description + "” from this tracker?";
  showError(deleteDialog, "");
  deleteDialog.showModal();
}

function focusExpense(id, selector) {
  const row = Array.from($("#expenses").children).find(node => node.dataset.id === id);
  const button = row && $(selector, row);
  if (button && !button.hidden) button.focus();
  else if (row) $(".edit", row).focus();
  else if (state.expenses.length && filter !== "all") {
    filterButtons.find(item => item.dataset.filter === filter).focus();
  } else {
    $("#add").focus();
  }
}

$("#add").addEventListener("click", () => openExpense());
$("#empty-add").addEventListener("click", () => openExpense());
$("#add-cycle").addEventListener("click", () => openCycle());
$("#edit-cycle").addEventListener("click", () => {
  const cycle = state.cycles.find(item => item.id === selectedCycle);
  if (cycle) openCycle(cycle);
});
cycleView.addEventListener("change", () => {
  selectedCycle = cycleView.value;
  filter = "all";
  render();
});
document.querySelectorAll("[data-close]").forEach(button =>
  button.addEventListener("click", () => button.closest("dialog").close())
);
for (const button of filterButtons) {
  button.addEventListener("click", () => {
    filter = button.dataset.filter;
    render();
  });
}
currencySelect.addEventListener("change", async () => {
  if (!await save({ ...state, currency: currencySelect.value })) currencySelect.value = state.currency;
});
cycleForm.addEventListener("input", () => {
  cycleFields.card.setCustomValidity("");
  cycleFields.end.setCustomValidity("");
});
cycleForm.addEventListener("submit", async event => {
  event.preventDefault();
  const cycle = {
    id: editingCycleId ?? newId(),
    card: cycleFields.card.value.trim(),
    start: cycleFields.start.value,
    end: cycleFields.end.value
  };
  if (!cycle.card) cycleFields.card.setCustomValidity("Enter a card nickname.");
  if (cycle.end < cycle.start) {
    cycleFields.end.setCustomValidity("The end date must be on or after the start date.");
  } else if (state.cycles.some(item =>
    item.id !== cycle.id &&
    item.card.toLocaleLowerCase(locale) === cycle.card.toLocaleLowerCase(locale) &&
    item.start <= cycle.end && item.end >= cycle.start
  )) {
    cycleFields.end.setCustomValidity("These dates overlap another statement cycle for this card.");
  }
  if (!cycleForm.reportValidity()) return;
  const cycles = editingCycleId
    ? state.cycles.map(item => item.id === editingCycleId ? cycle : item)
    : [...state.cycles, cycle];
  const previousCycle = selectedCycle;
  const previousFilter = filter;
  selectedCycle = cycle.id;
  if (!editingCycleId) filter = "all";
  if (await save({ ...state, cycles }, cycleDialog)) cycleView.focus();
  else {
    selectedCycle = previousCycle;
    filter = previousFilter;
    reconcileCycle();
    render();
  }
});
expenseForm.addEventListener("input", () => {
  fields.description.setCustomValidity("");
  fields.received.setCustomValidity("");
});
expenseForm.addEventListener("submit", async event => {
  event.preventDefault();
  const expense = {
    id: activeId ?? newId(),
    description: fields.description.value.trim(),
    payer: fields.payer.value.trim(),
    date: fields.date.value,
    cycleId: fields.cycle.value === "unassigned" ? null : fields.cycle.value,
    amount: readAmount(fields.amount),
    received: readAmount(fields.received)
  };
  if (!expense.description) fields.description.setCustomValidity("Enter an item or description.");
  if (expense.received > expense.amount) {
    fields.received.setCustomValidity("The amount reimbursed must be at or below the amount to recover.");
  }
  if (!expenseForm.reportValidity()) return;
  const adding = activeId === null;
  const expenses = adding
    ? [expense, ...state.expenses]
    : state.expenses.map(item => item.id === activeId ? expense : item);
  const previousCycle = selectedCycle;
  const previousFilter = filter;
  if (selectedCycle !== "all" && cycleOf(expense) !== selectedCycle) {
    selectedCycle = cycleOf(expense);
    filter = "all";
  }
  if (adding && !showExpense(expense)) filter = "all";
  if (await save({ ...state, expenses }, expenseDialog)) focusExpense(expense.id, ".edit");
  else {
    selectedCycle = previousCycle;
    filter = previousFilter;
    reconcileCycle();
    render();
  }
});
reimbursementForm.addEventListener("submit", async event => {
  event.preventDefault();
  const expense = state.expenses.find(item => item.id === activeId);
  const amount = readAmount(reimbursementAmount);
  if (!expense || !reimbursementForm.reportValidity() || amount > remaining(expense)) return;
  const expenses = state.expenses.map(item =>
    item.id === activeId ? { ...item, received: item.received + amount } : item
  );
  if (await save({ ...state, expenses }, reimbursementDialog)) focusExpense(expense.id, ".reimburse");
});
$("#delete-form").addEventListener("submit", async event => {
  event.preventDefault();
  const expenses = state.expenses.filter(item => item.id !== activeId);
  if (await save({ ...state, expenses }, deleteDialog)) $("#add").focus();
});
loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const submit = loginForm.querySelector("button");
  submit.disabled = true;
  try {
    const { status, result } = await trackerRequest("login", { passphrase: loginForm.elements.passphrase.value });
    if (status === 200) await connect();
    else showConnection(result.error, "login");
  } catch {
    showConnection("Could not sign in. Try again.", "login");
  } finally {
    loginForm.reset();
    submit.disabled = false;
  }
});
$("#reconnect").addEventListener("click", connect);
$("#sign-out").addEventListener("click", async () => {
  if (saving) return;
  try {
    const { status } = await trackerRequest("logout", {});
    if (status !== 200 && status !== 401) throw new Error("Sign-out failed");
    state = { currency: "PHP", expenses: [], cycles: [] };
    revision = "";
    selectedCycle = "all";
    filter = "all";
    render();
    announce("");
    showConnection("Signed out.", "login");
  } catch {
    announce("Could not sign out. Try again.");
  }
});
$("#export-data").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "expense-tracker-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("#import-data").addEventListener("click", () => {
  importForm.reset();
  showError(importDialog, "");
  importDialog.showModal();
});
importForm.addEventListener("submit", async event => {
  event.preventDefault();
  const file = importForm.elements.backup.files[0];
  if (!file || file.size > 2_000_000) {
    showError(importDialog, "Choose a tracker backup under 2 MB.");
    return;
  }
  let backup;
  try {
    backup = JSON.parse(await file.text());
    if (!Array.isArray(backup?.expenses) || !Array.isArray(backup.cycles ?? []) ||
        !Array.from(currencySelect.options).some(option => option.value === backup.currency)) throw new Error();
    if ([...(backup.cycles ?? []), ...backup.expenses].some(item => typeof item?.id !== "string")) throw new Error();
  } catch {
    showError(importDialog, "Choose a valid Expense Tracker JSON backup.");
    return;
  }
  if (state.expenses.length && backup.expenses.length && backup.currency !== state.currency) {
    showError(importDialog, "This backup uses " + backup.currency + ". The current tracker uses " + state.currency + ".");
    return;
  }
  const cycles = new Map(state.cycles.map(item => [item.id, item]));
  const expenses = new Map(state.expenses.map(item => [item.id, item]));
  for (const item of backup.cycles ?? []) {
    if (!cycles.has(item.id)) cycles.set(item.id, item);
  }
  for (const item of backup.expenses) {
    if (!expenses.has(item.id)) expenses.set(item.id, item);
  }
  const next = {
    currency: state.expenses.length || !backup.expenses.length ? state.currency : backup.currency,
    cycles: Array.from(cycles.values()),
    expenses: Array.from(expenses.values())
  };
  if (await save(next, importDialog)) announce("Backup imported to Google Sheets.");
});
connect();
