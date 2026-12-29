export async function signOutOfDashboard(){if((await fetch("/sam/dashboard/session",{method:"DELETE",credentials:"same-origin"})).ok)location.assign("/");}
