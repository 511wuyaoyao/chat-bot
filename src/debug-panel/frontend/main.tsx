/**
 * Frontend React 浏览器入口。
 */

import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./calendar.css";
import "./workspace.css";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Frontend root element not found");
}

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
