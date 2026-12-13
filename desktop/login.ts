export async function signOutOfDashboard() {
  if ((await fetch("/native/afmelden", { method:"POST" })).ok) window.location.assign("/login");
}
