import { SOCKET } from "./const.mjs";
import { HOST_ID, partSocket } from "../../../scripts/merged/shared.mjs";
const __socket = partSocket("market");

const handlers = [];

export function onMessage(fn) { handlers.push(fn); }

export function send(msg) {
  __socket.emit(msg);
  dispatch(msg);
}

function dispatch(msg) {
  for (const h of handlers) {
    Promise.resolve().then(() => h(msg)).catch(err => console.error("pokerole-market |", err));
  }
}

export function registerSocket() {
  __socket.on(dispatch);
}
