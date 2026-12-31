import { Directory, File, Paths } from "expo-file-system";
import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";

import { ensureSession } from "./api.ts";
import { API_URL, APP_BUILD } from "./config.ts";

export interface NoteItem {
  id: string;
  nameEn: string;
  nameAs: string | null;
  language: "as" | "en";
  sizeBytes: number;
  sha256: string;
  updatedAt: string;
  subject: { id: string; nameEn: string; nameAs: string | null } | null;
  /** Basic: another subject's note (Pro opens it). */
  locked: boolean;
}

/** An exam's notes, with Basic's one-subject choice. */
export interface NotesView {
  oneSubject: boolean;
  /** Basic: the subject chosen (null until a note is opened). */
  freeSubjectId: string | null;
  switchAt: string | null;
  canSwitch: boolean;
  switchAfterDays: number;
  notes: NoteItem[];
}

/** "2.4 MB" / "640 KB". */
export function fileSize(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** A PDF from our server, kept on the phone once opened. */
export interface PdfFile {
  /** Where the API serves it, e.g. "/notes/<id>/file". */
  path: string;
  id: string;
  sha256: string;
}

const noteFile = (note: NoteItem): PdfFile => ({ ...note, path: `/notes/${note.id}/file` });

const folder = () => new Directory(Paths.document, "notes");
/** One file per version: a re-uploaded PDF (new hash) downloads again, the old one is left. */
const fileFor = (pdf: PdfFile) => new File(folder(), `${pdf.id}-${pdf.sha256.slice(0, 12)}.pdf`);

/** Whether the PDF is already on the phone (always false in the web preview). */
function isSaved(pdf: PdfFile) {
  if (Platform.OS === "web") return false;
  try {
    return fileFor(pdf).exists;
  } catch {
    return false;
  }
}

async function download(pdf: PdfFile): Promise<File> {
  const token = await ensureSession();
  const dir = folder();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const target = fileFor(pdf);
  if (target.exists) return target;
  return File.downloadFileAsync(`${API_URL}/v1${pdf.path}`, target, {
    headers: { Authorization: `Bearer ${token}`, "X-App-Build": String(APP_BUILD) },
    idempotent: true,
  });
}

/** Opens the PDF in the phone's reader, downloading it first if needed. */
export async function openPdf(pdf: PdfFile, title: string) {
  if (Platform.OS === "web") {
    // The web preview: fetch with the session and show the PDF in a new tab.
    const token = await ensureSession();
    const response = await fetch(`${API_URL}/v1${pdf.path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`download failed (${response.status})`);
    const url = URL.createObjectURL(await response.blob());
    globalThis.open?.(url, "_blank");
    return;
  }
  const file = await download(pdf);
  await File.preview(file, { title, mimeType: "application/pdf" });
}

export const openNote = (note: NoteItem, title: string) => openPdf(noteFile(note), title);

/** Download and open state for one note row. */
export function useNote(note: NoteItem, title: string) {
  const [saved, setSaved] = useState(() => isSaved(noteFile(note)));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setSaved(isSaved(noteFile(note))), [note]);
  const open = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    try {
      await openNote(note, title);
      setSaved(isSaved(noteFile(note)));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [note, title]);
  return { saved, busy, failed, open };
}
