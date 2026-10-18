import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ResortProvider } from "./shared/Store";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ResortProvider>
      <App />
    </ResortProvider>
  </React.StrictMode>
);