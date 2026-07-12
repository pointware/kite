const STATUS_LABELS = { new: "신규", reviewing: "검토 중", approved: "승인", rejected: "반려" };
const PRIORITY_LABELS = { low: "낮음", normal: "보통", high: "높음" };

const state = { platform: null, records: [], query: "", status: "", assignee: "" };
const $ = (selector) => document.querySelector(selector);

function setNotice(message, kind = "error") {
  const notice = $("#notice");
  notice.textContent = message;
  notice.className = `notice ${kind === "success" ? "success" : ""}`;
  notice.hidden = !message;
}

async function loadRecords() {
  setNotice("");
  const result = await state.platform.records.list({ page: 1, pageSize: 100, q: state.query });
  state.records = result.items;
  refreshAssignees();
  render();
}

function filteredRecords() {
  return state.records.filter(({ data }) =>
    (!state.status || data.status === state.status) &&
    (!state.assignee || data.assignee === state.assignee)
  );
}

function refreshAssignees() {
  const select = $("#assignee-filter");
  const current = select.value;
  const names = [...new Set(state.records.map(({ data }) => data.assignee).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko"));
  select.replaceChildren(new Option("전체 담당자", ""), ...names.map((name) => new Option(name, name)));
  select.value = names.includes(current) ? current : "";
  state.assignee = select.value;
}

function makeCell(label, content) {
  const cell = document.createElement("td");
  cell.dataset.label = label;
  if (content instanceof Node) cell.append(content);
  else cell.textContent = content;
  return cell;
}

function render() {
  const rows = $("#request-rows");
  rows.replaceChildren();
  const visible = filteredRecords();
  for (const record of visible) {
    const row = document.createElement("tr");
    const title = document.createElement("div");
    title.className = "request-title";
    const strong = document.createElement("strong");
    strong.textContent = record.data.title;
    const small = document.createElement("small");
    small.textContent = `${record.data.requester} · ${record.data.notes || "메모 없음"}`;
    title.append(strong, small);

    const status = document.createElement("span");
    status.className = `badge status-${record.data.status}`;
    status.textContent = STATUS_LABELS[record.data.status] || record.data.status;

    const actions = document.createElement("div");
    actions.className = "row-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "수정";
    edit.addEventListener("click", () => openDialog(record));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete";
    remove.textContent = "삭제";
    remove.addEventListener("click", () => deleteRecord(record));
    actions.append(edit, remove);

    row.append(
      makeCell("요청", title), makeCell("부서", record.data.department), makeCell("상태", status),
      makeCell("담당자", record.data.assignee), makeCell("우선순위", PRIORITY_LABELS[record.data.priority] || record.data.priority),
      makeCell("요청일", record.data.requestedDate), makeCell("작업", actions)
    );
    rows.append(row);
  }
  $("#empty-state").hidden = visible.length > 0;
  $("#total-count").textContent = state.records.length;
  $("#new-count").textContent = state.records.filter(({ data }) => data.status === "new").length;
  $("#reviewing-count").textContent = state.records.filter(({ data }) => data.status === "reviewing").length;
  $("#approved-count").textContent = state.records.filter(({ data }) => data.status === "approved").length;
}

function openDialog(record = null) {
  const form = $("#request-form");
  form.reset();
  $("#record-id").value = record?.id || "";
  $("#dialog-title").textContent = record ? "요청 수정" : "새 요청 접수";
  if (record) {
    for (const [key, value] of Object.entries(record.data)) {
      if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value;
    }
  } else {
    form.elements.namedItem("requestedDate").value = new Date().toISOString().slice(0, 10);
  }
  $("#request-dialog").showModal();
  form.elements.namedItem("title").focus();
}

async function saveRecord(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const data = Object.fromEntries(new FormData(form));
  const id = $("#record-id").value;
  try {
    if (id) await state.platform.records.update(id, data);
    else await state.platform.records.create(data);
    $("#request-dialog").close();
    await loadRecords();
    setNotice(id ? "요청이 수정됨" : "새 요청이 접수됨", "success");
  } catch (error) {
    setNotice(error.message);
  }
}

async function deleteRecord(record) {
  if (!confirm(`“${record.data.title}” 요청을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`)) return;
  try {
    await state.platform.records.delete(record.id);
    await loadRecords();
    setNotice("요청이 삭제됨", "success");
  } catch (error) {
    setNotice(error.message);
  }
}

let searchTimer;
$("#search").addEventListener("input", (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.query = event.target.value.trim(); loadRecords().catch(showFatal); }, 250);
});
$("#status-filter").addEventListener("change", (event) => { state.status = event.target.value; render(); });
$("#assignee-filter").addEventListener("change", (event) => { state.assignee = event.target.value; render(); });
$("#refresh").addEventListener("click", () => loadRecords().catch(showFatal));
$("#new-request").addEventListener("click", () => openDialog());
$("#request-form").addEventListener("submit", saveRecord);
$("#close-dialog").addEventListener("click", () => $("#request-dialog").close());
$("#cancel-dialog").addEventListener("click", () => $("#request-dialog").close());

function showFatal(error) { setNotice(`데이터를 불러오지 못함: ${error.message}`); }

async function boot() {
  $("#today").textContent = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long" }).format(new Date());
  try {
    state.platform = await Platform.connect();
    await loadRecords();
  } catch (error) {
    showFatal(error);
  }
}

boot();
