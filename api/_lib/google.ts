import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { HttpError } from "./http.js";

const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const claims = z.object({
  sub: z.string().min(1).max(255),
  email: z.string().email().max(200),
  email_verified: z.literal(true),
  exp: z.number(),
});

export async function verifyGoogle(credential: string) {
  const audience = process.env.VITE_GOOGLE_CLIENT_ID;
  if (!audience) throw new HttpError(503, "Google sign-in isn't configured.");
  try {
    const { payload } = await jwtVerify(credential, keys, {
      algorithms: ["RS256"], audience,
      issuer: ["accounts.google.com", "https://accounts.google.com"],
      maxTokenAge: "10m",
      clockTolerance: 5,
    });
    return claims.parse(payload);
  } catch {
    throw new HttpError(401, "Couldn't verify your Google account. Please try again.");
  }
}
