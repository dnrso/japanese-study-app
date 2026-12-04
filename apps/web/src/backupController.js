import * as core from "@nihongo-study/core";
import { todayKey } from "@nihongo-study/storage-core";

const BACKUP_FORMAT = "nihongo-study-web-backup";
const BACKUP_VERSION = 1;

// Backup, restore, merge and sample-data reset controller for the 설정 tab.
export function createBackupController(ctx) {
  let storageStatus = "";

  function backupFileName() {
    const stamp = new Date().toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "");
    return `nihongo-study-backup-${stamp}.json`;
  }

  function renderStorageStatus() {
    ctx.applyPagePatch({
      text: {
        storageStatus
      }
    });
  }

  function setStorageStatus(message) {
    storageStatus = message;
    const element = ctx.byId("storageStatus");
    if (element) {
      element.textContent = message;
    }
  }

  async function resetSampleData() {
    const confirmed = await ctx.confirmModal.confirm({
      title: "모든 데이터 초기화",
      message: "저장된 공부 데이터를 모두 지우고 샘플 데이터로 되돌릴까요? 되돌릴 수 없습니다.",
      confirmLabel: "초기화",
      tone: "danger"
    });
    if (!confirmed) {
      return;
    }
    ctx.setState(await ctx.store.resetSampleData());
    ctx.resetTransientUiState();
    storageStatus = "모든 데이터를 초기화했습니다. (샘플 데이터)";
    ctx.renderAll();
    ctx.toast.show("모든 데이터를 샘플 데이터로 초기화했습니다.", { tone: "success" });
  }

  async function downloadBackup() {
    try {
      const exported = await ctx.store.exportData();
      const payload = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        data: exported.data
      };
      const fileName = backupFileName();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setStorageStatus(`백업 다운로드를 시작했습니다: ${fileName}`);
      ctx.toast.show(`백업 다운로드를 시작했습니다: ${fileName}`, { tone: "success" });
    } catch (error) {
      const message = error.message || String(error);
      setStorageStatus(`백업 다운로드 실패: ${message}`);
      ctx.toast.show(`백업 다운로드 실패\n${message}`, { tone: "error" });
    }
  }

  async function loadBackupFromFile(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    try {
      const confirmed = await ctx.confirmModal.confirm({
        title: "백업으로 교체",
        message: "지금 저장된 일본어 공부 데이터를 지우고 선택한 백업으로 교체할까요?",
        confirmLabel: "교체",
        tone: "danger"
      });
      if (!confirmed) {
        return;
      }
      const backup = core.parseBackupFile(await file.text());
      ctx.setState(await ctx.store.importFullBackup(backup));
      ctx.resetTransientUiState();
      storageStatus = `백업 교체 완료: ${file.name}`;
      ctx.renderAll();
      ctx.toast.show(`백업 교체를 완료했습니다: ${file.name}`, { tone: "success" });
    } catch (error) {
      const message = error.message || String(error);
      setStorageStatus(`백업 교체 실패: ${message}`);
      ctx.toast.show(`백업 교체 실패\n${message}`, { tone: "error" });
    } finally {
      input.value = "";
    }
  }

  async function mergeBackupFromFile(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    try {
      const confirmed = await ctx.confirmModal.confirm({
        title: "백업 합치기",
        message: "선택한 백업 데이터를 현재 데이터에 합칠까요? 겹치는 항목은 더 최근에 수정된 쪽이 남습니다.",
        confirmLabel: "합치기",
        tone: "primary"
      });
      if (!confirmed) {
        return;
      }
      const backup = core.parseBackupFile(await file.text());
      const current = await ctx.store.exportData();
      const result = core.mergeBackupData(
        core.backupData(current),
        core.backupData(backup),
        ctx.getSelectedDate() || todayKey()
      );
      ctx.setState(await ctx.store.importFullBackup({ data: result.data }));
      ctx.resetTransientUiState();
      storageStatus = `백업 합치기 완료: ${file.name} · 추가 ${result.summary.added}개, 갱신 ${result.summary.updated}개, 중복 제외 ${result.summary.skipped}개`;
      ctx.renderAll();
      ctx.toast.show(storageStatus, { tone: "success" });
    } catch (error) {
      const message = error.message || String(error);
      setStorageStatus(`백업 합치기 실패: ${message}`);
      ctx.toast.show(`백업 합치기 실패\n${message}`, { tone: "error" });
    } finally {
      input.value = "";
    }
  }

  function bindEvents() {
    ctx.byId("resetDataBtn")?.addEventListener("click", resetSampleData);
    ctx.byId("downloadBackupBtn")?.addEventListener("click", downloadBackup);
    ctx.byId("loadBackupBtn")?.addEventListener("click", () => ctx.byId("backupFileInput")?.click());
    ctx.byId("mergeBackupBtn")?.addEventListener("click", () => ctx.byId("mergeBackupFileInput")?.click());
    ctx.byId("backupFileInput")?.addEventListener("change", loadBackupFromFile);
    ctx.byId("mergeBackupFileInput")?.addEventListener("change", mergeBackupFromFile);
  }

  return {
    getStorageStatus: () => storageStatus,
    renderStorageStatus,
    setStorageStatus,
    resetSampleData,
    downloadBackup,
    loadBackupFromFile,
    mergeBackupFromFile,
    bindEvents
  };
}
