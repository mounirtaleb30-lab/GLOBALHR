/** Enregistre un contenu sous son nom (lien temporaire révoqué aussitôt) */
export function saveAs(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Ouvre un PDF dans un nouvel onglet (aperçu), sinon l'enregistre */
export function openPdf(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
  // Sans « noopener » : window.open renverrait toujours null (contenu local, même origine)
  const opened = window.open(url, '_blank');
  if (!opened) {
    URL.revokeObjectURL(url);
    saveAs(blob, fileName);
    return;
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
