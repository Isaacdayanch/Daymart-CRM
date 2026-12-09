"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function iniciarSesion(formData: FormData) {
  const correo = formData.get("correo");
  const contrasena = formData.get("contrasena");
  if (typeof correo !== "string" || typeof contrasena !== "string" || !correo || !contrasena) {
    return { error: "Pon tu correo y tu contraseña." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email: correo, password: contrasena });
  if (error) {
    return { error: "Correo o contraseña incorrectos." };
  }

  const siguiente = formData.get("siguiente");
  // Solo rutas internas ("/w/DM-16-0012"), nunca a otro sitio.
  if (typeof siguiente === "string" && /^\/(?!\/)[\w\-/.%]*$/.test(siguiente)) redirect(siguiente);
  redirect("/");
}

export async function cerrarSesion() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
