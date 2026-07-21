import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, PlatformApiError } from "./apiClient";
import { AppRegistry } from "./components/AppRegistry";
import { DeploymentDesk } from "./components/DeploymentDesk";
import { ResourceLedger } from "./components/ResourceLedger";
import { shortId } from "./formatters";
import type {
  ActionState,
  AppVersion,
  ContentResource,
  ResourceDocument,
  ResourceRevision,
  SiteApp
} from "./types";

type Notice = { tone: "success" | "error"; message: string } | null;

function errorMessage(error: unknown) {
  if (error instanceof PlatformApiError) return error.message;
  return "플랫폼 API에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

export function App() {
  const [apps, setApps] = useState<SiteApp[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [versions, setVersions] = useState<AppVersion[]>([]);
  const [resources, setResources] = useState<ContentResource[]>([]);
  const [resourceDocument, setResourceDocument] = useState<ResourceDocument | null>(null);
  const [revisions, setRevisions] = useState<ResourceRevision[]>([]);
  const [loadingApps, setLoadingApps] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingResource, setLoadingResource] = useState(false);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [resourceListError, setResourceListError] = useState<string | null>(null);
  const [resourceReadError, setResourceReadError] = useState<string | null>(null);
  const [resourceForRetry, setResourceForRetry] = useState<ContentResource | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [action, setAction] = useState<ActionState>(null);
  const detailRequestId = useRef(0);
  const resourceRequestId = useRef(0);

  const selectedApp = apps.find((item) => item.id === selectedId) ?? null;
  const latestDraft = useMemo(
    () => versions.find((version) => version.status !== "published"),
    [versions]
  );

  const loadApps = useCallback(async () => {
    setLoadingApps(true);
    setAppsError(null);
    try {
      const nextApps = await api.listApps();
      setApps(nextApps);
      setSelectedId((current) => {
        if (current && nextApps.some((item) => item.id === current)) return current;
        return nextApps[0]?.id ?? null;
      });
    } catch (error) {
      setAppsError(errorMessage(error));
    } finally {
      setLoadingApps(false);
    }
  }, []);

  const loadDetail = useCallback(async (app: SiteApp) => {
    const requestId = ++detailRequestId.current;
    resourceRequestId.current += 1;
    setLoadingDetail(true);
    setLoadingResource(false);
    setDetailError(null);
    setResourceListError(null);
    setResourceReadError(null);
    setResourceForRetry(null);
    setResourceDocument(null);
    setRevisions([]);
    try {
      const [versionResult, resourceResult] = await Promise.allSettled([
        api.listVersions(app.id),
        app.capabilities.resources.enabled ? api.listResources(app.id) : Promise.resolve([])
      ]);
      if (requestId !== detailRequestId.current) return;

      if (versionResult.status === "fulfilled") {
        setVersions(versionResult.value);
      } else {
        setVersions([]);
        setDetailError(errorMessage(versionResult.reason));
      }

      if (resourceResult.status === "fulfilled") {
        setResources(resourceResult.value);
      } else {
        setResources([]);
        setResourceListError(errorMessage(resourceResult.reason));
      }
    } finally {
      if (requestId === detailRequestId.current) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  useEffect(() => {
    if (selectedApp) void loadDetail(selectedApp);
  }, [selectedApp?.id, loadDetail]);

  async function refreshAfterAction(app: SiteApp) {
    const [nextApp] = await Promise.all([api.getApp(app.id), loadDetail(app)]);
    setApps((current) => current.map((item) => (item.id === nextApp.id ? nextApp : item)));
  }

  async function publish(version: AppVersion) {
    if (!selectedApp) return;
    setAction({ type: "publish", id: version.id });
    setNotice(null);
    try {
      await api.publishVersion(selectedApp.id, version.id);
      await refreshAfterAction(selectedApp);
      setNotice({ tone: "success", message: `버전 ${shortId(version.id)} 운영 배포 완료` });
    } catch (error) {
      setNotice({ tone: "error", message: errorMessage(error) });
    } finally {
      setAction(null);
    }
  }

  async function rollback(version: AppVersion) {
    if (!selectedApp) return;
    if (!window.confirm(`운영 포인터를 ${shortId(version.id)} 버전으로 되돌리시겠습니까?`)) return;
    setAction({ type: "rollback", id: version.id });
    setNotice(null);
    try {
      await api.rollback(selectedApp.id, version.id);
      await refreshAfterAction(selectedApp);
      setNotice({ tone: "success", message: `버전 ${shortId(version.id)} 롤백 완료` });
    } catch (error) {
      setNotice({ tone: "error", message: errorMessage(error) });
    } finally {
      setAction(null);
    }
  }

  async function uploadArtifact(baseVersion: AppVersion, archive: File) {
    if (!selectedApp) return;
    if (!archive.name.toLowerCase().endsWith(".zip")) {
      setNotice({ tone: "error", message: "ZIP 파일만 업로드 가능합니다." });
      return;
    }
    setAction({ type: "upload", id: baseVersion.id });
    setNotice(null);
    try {
      const version = await api.uploadArtifact(selectedApp.id, baseVersion.id, archive);
      await loadDetail(selectedApp);
      setNotice({ tone: "success", message: `수정본을 새 초안 ${shortId(version.id)} 버전으로 업로드 완료` });
    } catch (error) {
      setNotice({ tone: "error", message: errorMessage(error) });
    } finally {
      setAction(null);
    }
  }

  async function inspectResource(resource: ContentResource) {
    if (!selectedApp) return;
    const requestId = ++resourceRequestId.current;
    setLoadingResource(true);
    setResourceReadError(null);
    setResourceForRetry(resource);
    setResourceDocument(null);
    setRevisions([]);
    try {
      const [document, nextRevisions] = await Promise.all([
        api.getResource(selectedApp.id, resource),
        api.listResourceRevisions(selectedApp.id, resource.path, resource.revisionId)
      ]);
      if (requestId !== resourceRequestId.current) return;
      setResourceDocument(document);
      setRevisions(nextRevisions);
    } catch (error) {
      if (requestId === resourceRequestId.current) setResourceReadError(errorMessage(error));
    } finally {
      if (requestId === resourceRequestId.current) setLoadingResource(false);
    }
  }

  function closeInspector() {
    resourceRequestId.current += 1;
    setLoadingResource(false);
    setResourceReadError(null);
    setResourceForRetry(null);
    setResourceDocument(null);
    setRevisions([]);
  }

  async function restoreRevision(revision: ResourceRevision) {
    if (!selectedApp || !resourceDocument) return;
    if (!window.confirm(`${shortId(revision.id)} 리비전을 현재 콘텐츠로 복원하시겠습니까?`)) return;
    setAction({ type: "restore", id: revision.id });
    setNotice(null);
    try {
      const restored = await api.restoreResourceRevision(selectedApp.id, resourceDocument.path, revision.id, resourceDocument.etag);
      await Promise.all([loadDetail(selectedApp), inspectResource(restored)]);
      setNotice({ tone: "success", message: `${resourceDocument.path} 리비전 복원 완료` });
    } catch (error) {
      setNotice({ tone: "error", message: errorMessage(error) });
    } finally {
      setAction(null);
    }
  }

  const publishedCount = apps.filter((item) => item.currentVersionId).length;

  return (
    <div className="app-shell">
      <header className="masthead">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">S/O</span>
          <div><p className="eyebrow">INTERNAL PLATFORM · OPERATIONS</p><h1>Site Operations Desk</h1></div>
        </div>
        <div className={`connection-status ${appsError ? "is-offline" : ""}`} role="status">
          <span className="status-light" aria-hidden="true" />
          {appsError ? "API DISCONNECTED" : "PLATFORM CONNECTED"}
        </div>
      </header>

      <section className="ticker" aria-label="운영 요약">
        <div><span>등록 앱</span><strong>{loadingApps ? "··" : String(apps.length).padStart(2, "0")}</strong></div>
        <div><span>운영 중</span><strong>{loadingApps ? "··" : String(publishedCount).padStart(2, "0")}</strong></div>
        <div><span>선택 앱 리소스</span><strong>{loadingDetail ? "··" : String(resources.length).padStart(2, "0")}</strong></div>
        <p>정적 앱 배포와 콘텐츠 리비전의 단일 관제면</p>
      </section>

      {notice && (
        <div className={`notice notice-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
          <span>{notice.tone === "success" ? "완료" : "주의"}</span><p>{notice.message}</p>
          <button type="button" onClick={() => setNotice(null)} aria-label="알림 닫기">×</button>
        </div>
      )}

      <main id="main-content" className="control-grid">
        <AppRegistry apps={apps} selectedId={selectedId} loading={loadingApps} error={appsError} onSelect={setSelectedId} onRefresh={() => void loadApps()} />
        <DeploymentDesk
          app={selectedApp}
          versions={versions}
          latestDraft={latestDraft}
          loading={loadingDetail}
          error={detailError}
          action={action}
          onRetry={() => selectedApp && void loadDetail(selectedApp)}
          onPublish={(version) => void publish(version)}
          onRollback={(version) => void rollback(version)}
          onUpload={(version, archive) => void uploadArtifact(version, archive)}
        />
        <ResourceLedger
          app={selectedApp}
          resources={resources}
          document={resourceDocument}
          revisions={revisions}
          loadingList={loadingDetail}
          loadingDocument={loadingResource}
          listError={resourceListError}
          readError={resourceReadError}
          retryResource={resourceForRetry}
          action={action}
          onRetryList={() => selectedApp && void loadDetail(selectedApp)}
          onInspect={(resource) => void inspectResource(resource)}
          onClose={closeInspector}
          onRestore={(revision) => void restoreRevision(revision)}
        />
      </main>

      <footer>
        <span>INTERNAL USE ONLY</span>
        <p>Site Platform POC · 배포와 콘텐츠 변경은 리비전 단위로 기록됨</p>
        <span>{new Date().getFullYear()}</span>
      </footer>
    </div>
  );
}
