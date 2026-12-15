import { MODULE_ID, SOCKET } from "./constants.mjs";
import { registerSettings } from "./settings.mjs";
import { PrizeMoneyApp } from "./prize-app.mjs";
import { onRenderChatMessage, handleSocket } from "./chat.mjs";
import { HOST_ID, partHandle, partSocket, partHandleById } from "../../../scripts/merged/shared.mjs";
const __part = partHandle("prizemoney");
const __socket = partSocket("prizemoney");

Hooks.once("init", () => {
  registerSettings();
  __part.api = { open: () => PrizeMoneyApp.open() };
});

Hooks.once("ready", () => {
  __socket.on(handleSocket);
});

Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user.isGM) return;
  const tokens = controls.tokens;
  if (!tokens?.tools) return;
  tokens.tools[MODULE_ID] = {
    name: MODULE_ID,
    title: "PRPM.ControlTitle",
    icon: "fa-solid fa-sack-dollar",
    order: Object.keys(tokens.tools).length,
    button: true,
    visible: true,
    onChange: () => PrizeMoneyApp.open()
  };
});

Hooks.on("renderChatMessageHTML", onRenderChatMessage);
