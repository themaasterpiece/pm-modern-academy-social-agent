import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import "./index.css";
import { AuthProvider, useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { Toaster, Loading } from "./components/ui";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { Approvals } from "./pages/Approvals";
import { Calendar } from "./pages/Calendar";
import { Studio } from "./pages/Studio";
import { Competitors } from "./pages/Competitors";
import { Brand } from "./pages/Brand";
import { Media } from "./pages/Media";
import { Integrations } from "./pages/Integrations";
import { Analytics } from "./pages/Analytics";
import { Admissions } from "./pages/Admissions";
import { Automation } from "./pages/Automation";
import { Notifications } from "./pages/Notifications";
import { Publishing } from "./pages/Publishing";
import { Settings } from "./pages/Settings";
import { Users } from "./pages/Users";
import { Upload } from "./pages/Upload";
import { Mobile } from "./pages/Mobile";

function Protected({ children, staffOk = false, next }: { children: ReactNode; staffOk?: boolean; next?: string }) {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  if (!me) return <Navigate to={staffOk ? "/login?next=/upload" : next ? `/login?next=${encodeURIComponent(next)}` : "/login"} replace />;
  // Staff uploaders only have the phone upload page.
  if (me.user.role === "UPLOADER" && !staffOk) return <Navigate to="/upload" replace />;
  return <>{children}</>;
}

const router = createBrowserRouter([
  { path: "/login", element: <Login /> },
  { path: "/upload", element: <Protected staffOk><Upload /></Protected> },
  { path: "/m", element: <Protected next={window.location.pathname + window.location.search}><Mobile /></Protected> },
  {
    path: "/",
    element: <Protected><Layout /></Protected>,
    children: [
      { index: true, element: <Dashboard /> },
      { path: "approvals", element: <Approvals /> },
      { path: "calendar", element: <Calendar /> },
      { path: "studio", element: <Studio /> },
      { path: "competitors", element: <Competitors /> },
      { path: "brand", element: <Brand /> },
      { path: "media-library", element: <Media /> },
      { path: "integrations/:platform", element: <Integrations /> },
      { path: "analytics", element: <Analytics /> },
      { path: "admissions", element: <Admissions /> },
      { path: "automation", element: <Automation /> },
      { path: "notifications", element: <Notifications /> },
      { path: "publishing", element: <Publishing /> },
      { path: "settings", element: <Settings /> },
      { path: "settings/health", element: <Settings /> },
      { path: "users", element: <Users /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
      <Toaster />
    </AuthProvider>
  </StrictMode>,
);
