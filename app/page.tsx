import Scene from "@/components/Scene";

// The Google key is limited by Google to this site's address, so the browser can carry it.
export default function Page() {
  return (
    <>
      <Scene />
      <div id="gk" data-k={process.env.GOOGLE_MAP_TILES_KEY ?? ""} hidden />
    </>
  );
}
