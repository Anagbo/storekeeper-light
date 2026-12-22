// Hands a finished file to the browser as a download, through a link to a Blob. Nothing goes over the network. The
// address of the Blob is given back a moment later, once the browser has taken the file.
const RELEASE_AFTER_MS = 1000;

export function saveFile(content, type, name) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), RELEASE_AFTER_MS);
  }
}
