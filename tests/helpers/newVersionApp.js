// For the tests of a new version (newVersionEdge, newVersionTakeOverEdge): what is asked of the page of the production build.
export const SCRIPT = `new URL(document.querySelector('script[type="module"][src]').src).pathname`;
export const entryOf = (files) => /<script type="module"[^>]* src="([^"]+)"/.exec(files.get("/index.html").toString("utf8"))[1];
export const MESSAGE = `!!document.querySelector("[data-new-version]")`;
export const UPDATE = `navigator.serviceWorker.getRegistration().then((registration) => registration.update()).then(() => true)`;
export const WAITING = `navigator.serviceWorker.getRegistration().then((registration) => !!registration.waiting)`;
