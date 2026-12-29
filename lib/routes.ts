// Leela's four Aquatic Park swims, traced from her sketch onto OpenStreetMap's piers, breakwater
// and shoreline (each line kept 25 m or more off them; the cove loop passes inside the floats off the west beach). Out-and-back unless marked as a loop.
import type { LngLat } from "./geo";

export type Route = { id: string; name: string; short: string; loop: boolean; path: LngLat[]; note: string };
const START: LngLat = [-122.4216, 37.8082]; // off the beach in front of the Dolphin and South End clubs
const UP_HYDE: LngLat[] = [[-122.4222, 37.809], [-122.4232, 37.8097], [-122.4239, 37.8101]];
const OPENING: LngLat = [-122.424, 37.81045];
const FAR_FLAG: LngLat = [-122.42478, 37.80752]; // east end of the line of floats; Leela's route is a straight line to it

export const ROUTES: Route[] = [
  {
    id: "flag", name: "Far flag", short: "Far flag", loop: false,
    path: [START, FAR_FLAG],
    note: "Straight out to the far flag by the floats, and back.",
  },
  {
    id: "loop", name: "Cove loop", short: "Cove loop", loop: true,
    path: [START, ...UP_HYDE.slice(0, 2), [-122.4238, 37.8099], [-122.4248, 37.8099], [-122.4256, 37.8096], [-122.4261, 37.809],
      [-122.4259, 37.8083], [-122.4256, 37.8076], [-122.425, 37.80715], [-122.4243, 37.8071], [-122.4232, 37.8076], [-122.4222, 37.808], START],
    note: "Inside the piers, one lap.",
  },
  {
    id: "east", name: "Out and east past Hyde Street", short: "East", loop: false,
    path: [START, ...UP_HYDE, OPENING, [-122.4238, 37.811], [-122.423, 37.8114], [-122.4218, 37.8119], [-122.4205, 37.8123], [-122.42, 37.8124]],
    note: "Out the opening, east along the outside of the breakwater, and back.",
  },
  {
    id: "west", name: "Around the pier toward Fort Mason", short: "West", loop: false,
    path: [START, ...UP_HYDE, OPENING, [-122.4241, 37.811], [-122.4248, 37.8113], [-122.4256, 37.8113], [-122.4264, 37.8109], [-122.4271, 37.8102], [-122.428, 37.8099]],
    note: "Out the opening, around the end of Municipal Pier, west toward Fort Mason, and back.",
  },
];

// The two marks Leela swims by.
export const MARKS = [
  { id: "flag", name: "Far flag", at: FAR_FLAG, how: "At the east end of the line of floats, where your Far flag route turns." },
  { id: "buoy", name: "Opening buoy", at: [-122.42407, 37.81039] as LngLat, how: "Placed where a buoy shows in NOAA's Feb 2025 photo." },
];
