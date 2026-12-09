import { createRoot } from "react-dom/client";
import "@gooddata/sdk-ui-kit/styles/css/main.css";
import "@gooddata/sdk-ui-charts/styles/css/main.css";
import "@gooddata/sdk-ui-pivot/styles/css/main.css";
import "@gooddata/sdk-ui-ext/styles/css/main.css";
import "@gooddata/sdk-ui-geo/styles/css/main.css";
import "@gooddata/sdk-ui-filters/styles/css/main.css";
import "@gooddata/sdk-ui-dashboard/styles/css/main.css";
import "./styles.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  // no StrictMode: the GoodData <Dashboard> component does not survive React's dev double-mount
  <App />,
);
