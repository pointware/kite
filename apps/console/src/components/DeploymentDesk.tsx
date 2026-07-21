import { api } from "../apiClient";
import { formatDate, shortId } from "../formatters";
import type { ActionState, AppVersion, SiteApp } from "../types";
import { EmptyState, ErrorState, LoadingRows } from "./StateViews";

type Props = {
  app: SiteApp | null;
  versions: AppVersion[];
  latestDraft: AppVersion | undefined;
  loading: boolean;
  error: string | null;
  action: ActionState;
  onRetry: () => void;
  onPublish: (version: AppVersion) => void;
  onRollback: (version: AppVersion) => void;
  onUpload: (version: AppVersion, archive: File) => void;
};

export function DeploymentDesk({ app, versions, latestDraft, loading, error, action, onRetry, onPublish, onRollback, onUpload }: Props) {
  return (
    <section className="deployment-panel" aria-labelledby="deployment-title">
      {!app ? (
        <EmptyState title="선택된 앱 없음" message="레지스터에서 앱을 선택하면 배포 상태와 버전을 확인 가능" />
      ) : (
        <>
          <div className="app-brief">
            <div><p className="kicker">02 / DEPLOYMENT DESK</p><h2 id="deployment-title">{app.name}</h2><p className="slug-line">SITE://{app.slug}</p></div>
            <span className={`live-stamp ${app.currentVersionId ? "" : "is-muted"}`}>{app.currentVersionId ? "LIVE" : "UNPUBLISHED"}</span>
          </div>

          <div className="endpoint-board">
            <EndpointCard label="LIVE CHANNEL" value={app.currentVersionId ? `/sites/${app.slug}/` : "배포 대기 중"} href={app.currentVersionId ? api.liveUrl(app) : undefined} tone="live" />
            <EndpointCard label="LATEST DRAFT" value={latestDraft ? `/drafts/…/${shortId(latestDraft.id)}` : "초안 없음"} href={latestDraft ? api.draftUrl(app.id, latestDraft.id) : undefined} tone="draft" />
          </div>

          {error ? (
            <ErrorState message={error} onRetry={onRetry} />
          ) : (
            <div className="desk-section">
              <div className="desk-heading"><h3>버전 대장</h3><span>{versions.length} ENTRIES</span></div>
              {loading ? (
                <LoadingRows label="버전 정보를 불러오는 중" count={3} />
              ) : versions.length === 0 ? (
                <EmptyState title="업로드된 버전 없음" message="정적 산출물 업로드 후 초안과 배포 작업 가능" compact />
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>버전</th><th>상태</th><th>생성</th><th>배포</th><th>자료</th><th><span className="sr-only">작업</span></th></tr></thead>
                    <tbody>
                      {versions.map((version) => {
                        const isCurrent = app.currentVersionId === version.id;
                        const isBusy = action?.id === version.id;
                        const isUploading = action?.type === "upload" && isBusy;
                        const isPublishing = action?.type === "publish" && isBusy;
                        const isRollingBack = action?.type === "rollback" && isBusy;
                        return (
                          <tr key={version.id} className={isCurrent ? "is-current" : ""}>
                            <td><strong>{shortId(version.id)}</strong>{isCurrent && <small>CURRENT</small>}</td>
                            <td><StatusTag value={isCurrent ? "live" : version.status} /></td>
                            <td>{formatDate(version.createdAt)}</td><td>{formatDate(version.publishedAt)}</td>
                            <td>
                              <div className="artifact-actions">
                                <a className="text-action" href={api.artifactUrl(app.id, version.id)} download>ZIP 받기</a>
                                <label className={`text-action artifact-upload ${action ? "is-disabled" : ""}`}>
                                  {isUploading ? "올리는 중…" : "수정본 올리기"}
                                  <input
                                    className="sr-only"
                                    type="file"
                                    accept=".zip,application/zip"
                                    disabled={Boolean(action)}
                                    onChange={(event) => {
                                      const input = event.currentTarget;
                                      const archive = input.files?.[0];
                                      if (archive) onUpload(version, archive);
                                      input.value = "";
                                    }}
                                  />
                                </label>
                              </div>
                            </td>
                            <td>
                              {isCurrent ? <span className="current-label">운영 중</span> : version.status === "draft" ? (
                                <button className="text-action" type="button" disabled={Boolean(action)} onClick={() => onPublish(version)}>{isPublishing ? "배포 중…" : "배포"}</button>
                              ) : (
                                <button className="text-action" type="button" disabled={Boolean(action)} onClick={() => onRollback(version)}>{isRollingBack ? "복원 중…" : "롤백"}</button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function StatusTag({ value }: { value: string }) {
  return <span className={`status-tag status-${value.toLowerCase()}`}>{value.toUpperCase()}</span>;
}

function EndpointCard({ label, value, href, tone }: { label: string; value: string; href?: string; tone: "live" | "draft" }) {
  return (
    <div className={`endpoint-card endpoint-${tone}`}>
      <p>{label}</p><div><strong>{value}</strong>{href ? <a href={href} target="_blank" rel="noreferrer" aria-label={`${label} 새 창에서 열기`}>↗</a> : <span aria-hidden="true">—</span>}</div>
    </div>
  );
}
