// Save one in-memory file: Blob + object URL + a clicked anchor. No network.
export function downloadFile(file: { name: string; mime: string; data: Uint8Array | string }): void {
  const blob = new Blob([file.data as BlobPart], { type: file.mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
