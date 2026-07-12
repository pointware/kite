const state = { platform: null, items: [], page: 1, pageSize: 5, total: 0, q: "", sort: "", direction: "asc" };
const $ = (selector) => document.querySelector(selector);

function showToast(message, tone = "success") {
  const toast = $("#toast");
  toast.textContent = message;
  toast.dataset.tone = tone;
  toast.classList.add("is-visible");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

function td(text, className = "") {
  const cell = document.createElement("td");
  cell.textContent = text;
  if (className) cell.className = className;
  return cell;
}

function render() {
  const body = $("#records");
  body.replaceChildren();
  for (const record of state.items) {
    const row = document.createElement("tr");
    row.append(td(record.data.sku, "mono"), td(record.data.itemName), td(record.data.category));
    row.append(td(String(record.data.quantity), "quantity"));
    const status = td(record.data.active ? "ACTIVE" : "PAUSED");
    status.innerHTML = `<span class="badge ${record.data.active ? "is-active" : ""}">${status.textContent}</span>`;
    row.append(status, td(record.data.receivedOn, "mono"));
    const actions = document.createElement("td");
    actions.className = "row-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "수정";
    edit.addEventListener("click", () => openDialog(record));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "삭제";
    remove.className = "danger";
    remove.addEventListener("click", () => deleteRecord(record));
    actions.append(edit, remove);
    row.append(actions);
    body.append(row);
  }

  $("#empty").hidden = state.items.length > 0;
  $("#total-count").textContent = state.total.toLocaleString("ko-KR");
  $("#page-count").textContent = state.items.length.toLocaleString("ko-KR");
  $("#quantity-count").textContent = state.items.reduce((sum, item) => sum + item.data.quantity, 0).toLocaleString("ko-KR");
  const pages = Math.max(1, Math.ceil(state.total / state.pageSize));
  $("#page-label").textContent = `${state.page} / ${pages}`;
  $("#previous").disabled = state.page === 1;
  $("#next").disabled = state.page >= pages;
}

async function loadRecords() {
  const result = await state.platform.records.list({
    page: state.page,
    pageSize: state.pageSize,
    direction: state.direction,
    q: state.q,
    sort: state.sort
  });
  state.items = result.items;
  state.total = result.total;
  render();
}

function openDialog(record = null) {
  const form = $("#record-form");
  form.reset();
  form.elements.id.value = record?.id || "";
  $("#dialog-title").textContent = record ? "품목 수정" : "새 품목";
  if (record) {
    for (const [key, value] of Object.entries(record.data)) {
      const field = form.elements[key];
      if (!field) continue;
      if (field.type === "checkbox") field.checked = value;
      else field.value = value ?? "";
    }
  }
  $("#record-dialog").showModal();
}

async function saveRecord(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const id = form.elements.id.value;
  const data = {
    sku: form.elements.sku.value.trim(),
    itemName: form.elements.itemName.value.trim(),
    category: form.elements.category.value.trim(),
    quantity: Number(form.elements.quantity.value),
    active: form.elements.active.checked,
    receivedOn: form.elements.receivedOn.value,
    note: form.elements.note.value.trim() || null
  };
  try {
    if (id) await state.platform.records.update(id, data);
    else await state.platform.records.create(data);
    $("#record-dialog").close();
    await loadRecords();
    showToast(id ? "레코드 수정 완료" : "레코드 생성 완료");
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function deleteRecord(record) {
  if (!confirm(`${record.data.itemName} 레코드를 삭제하시겠습니까?`)) return;
  try {
    await state.platform.records.delete(record.id);
    if (state.items.length === 1 && state.page > 1) state.page -= 1;
    await loadRecords();
    showToast("레코드 삭제 완료");
  } catch (error) {
    showToast(error.message, "error");
  }
}

function bindEvents() {
  $("#add-button").addEventListener("click", () => openDialog());
  $("#close-dialog").addEventListener("click", () => $("#record-dialog").close());
  $("#cancel-button").addEventListener("click", () => $("#record-dialog").close());
  $("#record-form").addEventListener("submit", saveRecord);
  $("#previous").addEventListener("click", async () => { state.page -= 1; await loadRecords(); });
  $("#next").addEventListener("click", async () => { state.page += 1; await loadRecords(); });
  $("#search").addEventListener("input", (event) => {
    clearTimeout(bindEvents.searchTimer);
    bindEvents.searchTimer = setTimeout(async () => { state.q = event.target.value.trim(); state.page = 1; await loadRecords(); }, 250);
  });
  for (const id of ["sort", "direction"]) {
    $("#" + id).addEventListener("change", async (event) => { state[id] = event.target.value; state.page = 1; await loadRecords(); });
  }
}

async function start() {
  bindEvents();
  try {
    state.platform = await Platform.connect();
    await loadRecords();
  } catch (error) {
    showToast(error.message, "error");
    $("#empty").hidden = false;
    $("#empty").textContent = "플랫폼 데이터를 불러오지 못함";
  }
}

start();
