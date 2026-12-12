import { useEffect, useState } from "react";
import Guest from "./guest/Guest";
import GuestPhone from "./guest-phone/GuestPhone";
import Terms from "./Terms";
import {
  GuestRegistration,
  GuestPortal,
  GuestSettings,
  SignInPortal,
  ManagerWorkspace,
  StaffWorkspace,
} from "./auth/Access";
import { ConfirmationProvider } from "./shared/UI";

const routes = {
  "/guest": Guest,
  "/guest-phone": GuestPhone,
  "/terms": Terms,
  "/guest-register": GuestRegistration,
  "/sign-in": SignInPortal,
  "/guest-login": GuestPortal,
  "/guest-settings": GuestSettings,
  "/staff": SignInPortal,
  "/staff-login": SignInPortal,
  "/staff/app": StaffWorkspace,
  "/manager": SignInPortal,
  "/manager/app": ManagerWorkspace,
  "/system-admin": SignInPortal,
  "/system-admin/app": ManagerWorkspace,
};

export default function App() {
  const [path, setPath] = useState(
    () => window.location.hash.slice(1) || "/guest"
  );

  useEffect(() => {
    const onHashChange = () => {
      setPath(window.location.hash.slice(1) || "/guest");
    };

    window.addEventListener("hashchange", onHashChange);

    return () => {
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  const Page = routes[path] || Guest;

  return (
    <ConfirmationProvider>
      <Page key={path} />
    </ConfirmationProvider>
  );
}