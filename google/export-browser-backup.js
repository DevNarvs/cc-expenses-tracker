(() => {
  if (!window.location.hostname.endsWith(".chatgpt.site")) {
    throw new Error("Open the original Expense Tracker in the browser that contains your records.");
  }
  const data = localStorage.getItem("expense-tracker.v1");
  if (!data) throw new Error("This browser has no saved Expense Tracker entries.");
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "expense-tracker-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
})();
