import { formatBytes, formatDate, shortId } from "../formatters";
import type { ActionState, ContentResource, ResourceDocument, ResourceRevision, SiteApp } from "../types";
import { EmptyState, ErrorState, LoadingRows } from "./StateViews";

type Props = {
  app: SiteApp | null;
  resources: ContentResource[];
  document: ResourceDocument | null;
  revisions: ResourceRevision[];
  loadingList: boolean;
  loadingDocument: boolean;
  listError: string | null;
  readError: string | null;
  retryResource: ContentResource | null;
  action: ActionState;
  onRetryList: () => void;
  onInspect: (resource: ContentResource) => void;
  onClose: () => void;
  onRestore: (revision: ResourceRevision) => void;
};

export function ResourceLedger(props: Props) {
  const { app, resources, document, revisions, loadingList, loadingDocument, listError, readError, retryResource, action, onRetryList, onInspect, onClose, onRestore } = props;
  return (
    <aside className="resource-panel" aria-labelledby="resource-title">
      <div className="section-heading">
        <div><p className="kicker">03 / CONTENT LEDGER</p><h2 id="resource-title">리소스</h2></div>
        {app?.capabilities.resources.enabled && <span className="section-count">{resources.length}</span>}
      </div>

      {!app ? (
        <EmptyState title="앱 선택 필요" message="리소스 기능을 사용하는 앱 선택 필요" compact />
      ) : !app.capabilities.resources.enabled ? (
        <EmptyState title="리소스 미사용" message="이 앱은 JSON·Markdown 리소스 기능을 활성화하지 않음" compact />
      ) : loadingList ? (
        <LoadingRows label="리소스를 불러오는 중" count={3} />
      ) : listError ? (
        <ErrorState message={listError} onRetry={onRetryList} />
      ) : resources.length === 0 ? (
        <EmptyState title="리소스 없음" message="JSON 또는 Markdown을 추가하면 리비전 기록이 시작됨" compact />
      ) : (
        <ul className="resource-list" aria-label="콘텐츠 리소스 목록">
          {resources.map((resource) => (
            <li key={resource.path}>
              <button type="button" onClick={() => onInspect(resource)} className={document?.path === resource.path ? "is-selected" : ""}>
                <span className={`file-glyph ${resource.contentType.includes("json") ? "is-json" : "is-md"}`}>{resource.contentType.includes("json") ? "{}" : "MD"}</span>
                <span><strong>{resource.path}</strong><small>{formatBytes(resource.sizeBytes)} · {formatDate(resource.updatedAt)}</small></span>
                <span aria-hidden="true">→</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {(loadingDocument || document || readError) && (
        <div className="inspector" aria-live="polite">
          {loadingDocument ? (
            <LoadingRows label="원문과 리비전을 불러오는 중" count={4} />
          ) : readError && retryResource ? (
            <ErrorState message={readError} onRetry={() => onInspect(retryResource)} />
          ) : document && (
            <>
              <div className="inspector-heading">
                <div><p>RAW SOURCE</p><h3>{document.path}</h3></div>
                <button type="button" onClick={onClose} aria-label="원문 검사 패널 닫기">×</button>
              </div>
              <div className="resource-meta"><span>REV {shortId(document.revisionId)}</span><span>{document.etag}</span></div>
              <pre tabIndex={0} aria-label={`${document.path} 원문`}><code>{document.content}</code></pre>
              <div className="revision-heading"><h4>리비전 기록</h4><span>{revisions.length}</span></div>
              {revisions.length === 0 ? <p className="no-revisions">이전 리비전 없음</p> : (
                <ol className="revision-list">
                  {revisions.map((revision, index) => (
                    <li key={revision.id}>
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      <div><strong>{shortId(revision.id)}</strong><small>{formatDate(revision.createdAt)}</small></div>
                      {revision.isCurrent ? <em>CURRENT</em> : <button type="button" className="text-action" disabled={Boolean(action)} onClick={() => onRestore(revision)}>{action?.id === revision.id ? "복원 중…" : "복원"}</button>}
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}
