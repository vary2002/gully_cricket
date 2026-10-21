import toast from "react-hot-toast";

/** Native share sheet on phones, copy-to-clipboard elsewhere. */
export function shareLink(title: string, url = window.location.href) {
  if (navigator.share) {
    navigator.share({ title, url }).catch(() => {});
  } else {
    navigator.clipboard?.writeText(url).then(() => toast.success("Link copied"), () => toast(url));
  }
}
