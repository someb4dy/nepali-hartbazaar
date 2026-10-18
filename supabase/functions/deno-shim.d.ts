// Type-check-only stand-in for the Deno runtime globals used by the function entry points.
declare const Deno: {
  serve(handler: (req: Request) => Response | Promise<Response>): void
  env: { get(name: string): string | undefined }
}
