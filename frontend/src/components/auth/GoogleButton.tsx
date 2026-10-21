import { GoogleLogin } from "@react-oauth/google";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";
import api, { apiError } from "../../services/api";
import { useAuthStore } from "../../store/authStore";
import { GOOGLE_CLIENT_ID } from "../../lib/config";

/** "Continue with Google" — renders nothing unless VITE_GOOGLE_CLIENT_ID is set. */
export function GoogleButton({ redirectTo = "/dashboard" }: { redirectTo?: string }) {
  const setSession = useAuthStore((s) => s.setSession);
  const navigate = useNavigate();
  if (!GOOGLE_CLIENT_ID) return null;

  return (
    <div className="space-y-6">
      <div className="flex justify-center">
        <GoogleLogin
          theme="filled_black"
          shape="pill"
          text="continue_with"
          onSuccess={async ({ credential }) => {
            if (!credential) return;
            try {
              const res = await api.post("/auth/social-login/", { provider: "google", token: credential });
              setSession(res.data.access, res.data.user);
              toast.success(res.data.created ? "Welcome! Your account is ready." : "Signed in.");
              navigate(redirectTo);
            } catch (err) {
              toast.error(apiError(err, "Google sign-in failed."));
            }
          }}
          onError={() => toast.error("Google sign-in was cancelled or failed.")}
        />
      </div>
      <div className="relative">
        <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-white/10" /></div>
        <div className="relative flex justify-center">
          <span className="bg-ink-900 px-3 text-xs text-ink-500">or use email</span>
        </div>
      </div>
    </div>
  );
}
