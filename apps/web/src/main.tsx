import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from "react-router";
import { BASENAME, IS_ADMIN_AREA } from "./lib/org";
import { Invite } from "./pages/Invite";
import { Admin } from "./pages/Admin";
import { Welcome } from "./pages/Welcome";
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
import { ProAccess, ProPlan, ProJobs, ProProviders, ProSettings, ProStudio } from "./pages/Pro";

function Protected({ children, staffOk = false, keepPath = false }: { children: ReactNode; staffOk?: boolean; keepPath?: boolean }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  // Paths here are inside the organization's address (React Router basename), so "next" never repeats it.
  if (!me) return <Navigate to={staffOk ? "/login?next=/upload" : keepPath ? `/login?next=${encodeURIComponent(loc.pathname + loc.search)}` : "/login"} replace />;
  // Staff uploaders only have the phone upload page.
  if (me.user.role === "UPLOADER" && !staffOk) return <Navigate to="/upload" replace />;
  return <>{children}</>;
}

const adminRouter = () => createBrowserRouter([
  { path: "/login", element: <Login /> },
  { path: "/", element: <Protected><Admin /></Protected> },
  { path: "*", element: <Navigate to="/" replace /> },
], { basename: BASENAME });

const orgRouter = () => createBrowserRouter([
  { path: "/login", element: <Login /> },
  { path: "/upload", element: <Protected staffOk><Upload /></Protected> },
  { path: "/m", element: <Protected keepPath><Mobile /></Protected> },
  { path: "/invite/:token", element: <Invite /> },
  { path: "/welcome", element: <Protected><Welcome /></Protected> },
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
      { path: "pro", element: <ProStudio /> },
      { path: "pro/plan", element: <ProPlan /> },
      { path: "pro/jobs", element: <ProJobs /> },
      { path: "pro/providers", element: <ProProviders /> },
      { path: "pro/settings", element: <ProSettings /> },
      { path: "pro/access", element: <ProAccess /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
], { basename: BASENAME });

const router = IS_ADMIN_AREA ? adminRouter() : orgRouter();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AuthProvider>
      <RouterProvider router={router} />
      <Toaster />
    </AuthProvider>
  </StrictMode>,
);
