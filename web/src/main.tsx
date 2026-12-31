import "@fontsource-variable/schibsted-grotesk";
import "@fontsource/commit-mono/400.css";
import "@fontsource/commit-mono/700.css";
import "./styles.css";
import { lazy, StrictMode, Suspense, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { ApiError, request, type User } from "./api";
import { Dashboard } from "./pages/Dashboard";
import { SignIn } from "./pages/SignIn";
import { Notice, ToastProvider } from "./ui";

const RoomPage = lazy(() => import("./pages/Room"));

function App() {
  // undefined: still checking; null: signed out.
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");

  useEffect(() => {
    request<User>("/auth/me").then(setUser, (failure: ApiError) =>
      failure.status === 401 ? setUser(null) : setError(failure.message),
    );
  }, []);

  const signOut = useCallback(async () => {
    await request("/auth/logout", "POST");
    setUser(null);
  }, []);

  if (error) {
    return (
      <Notice title="Codenest is not responding" text={error}>
        <button onClick={() => location.reload()}>Try again</button>
      </Notice>
    );
  }
  if (user === undefined) return <Notice title="Opening Codenest" />;
  if (user === null) return <SignIn onSignedIn={setUser} />;
  return (
    <Suspense fallback={<Notice title="Opening the editor" />}>
      <Routes>
        <Route path="/" element={<Dashboard user={user} onSignOut={signOut} />} />
        <Route path="/room/:roomId" element={<RoomRoute user={user} />} />
        <Route path="/join/:code" element={<Join />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

function RoomRoute({ user }: { user: User }) {
  const { roomId } = useParams();
  return <RoomPage key={roomId} roomId={roomId!} user={user} />;
}

function Join() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  useEffect(() => {
    request<{ id: string }>("/rooms/join", "POST", { code }).then(
      ({ id }) => navigate(`/room/${id}`, { replace: true }),
      (failure: Error) => setError(failure.message),
    );
  }, [code, navigate]);
  if (!error) return <Notice title="Joining the room" />;
  return (
    <Notice title="Could not join" text={`${error}. Ask the room owner for a new one.`}>
      <button onClick={() => navigate("/")}>Go to your rooms</button>
    </Notice>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <App />
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
