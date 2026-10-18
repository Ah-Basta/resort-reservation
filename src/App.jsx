import { useEffect, useState } from "react";
import Guest from "./guest/Guest";
import GuestPhone from "./guest-phone/GuestPhone";
import {
  GuestRegistration,
  GuestPortal,
  ManagerPortal,
  StaffPortal,
} from "./auth/Access";

const routes = {
  "/guest": Guest,
  "/guest-phone": GuestPhone,
  "/guest-register": GuestRegistration,
  "/guest-login": GuestPortal,
  "/staff": StaffPortal,
  "/staff-login": StaffPortal,
  "/manager": ManagerPortal,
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

  return <Page key={path} />;
}