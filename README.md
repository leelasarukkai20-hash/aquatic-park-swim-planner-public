# Aquatic Park Swim Planner

A 3D view of Aquatic Park in San Francisco that shows the Bay's current over the next 12 hours, and what it does to a swim there.

**[Open the planner](https://aquatic-park-3d.vercel.app)** · **[Use it in Claude](https://aquatic-park-3d.vercel.app/claude)**

![Aquatic Park from above, with moving lines showing the current](aquatic-park.jpg)

Built by Leela Sarukkai.

## What it does

- Draws the surface current as moving lines on the water, with a time slider.
- Shows four regular swims from the beach: Far flag, Cove loop, East and West.
- Shows water temperature, wind and tides.
- Answers questions in Claude, such as "Is the cove calm at 7?", through a read-only connector that needs no sign-in.

## Where the data comes from

- **Current:** NOAA's San Francisco Bay forecast model (SFBOFS), read cell by cell. It is a forecast, not a measurement.
- **Wind:** NOAA's station at Crissy Field.
- **Water temperature:** the nearest sensor that is reporting, from USGS or NOAA. There is none in the cove itself.
- **City and shoreline:** Google's 3D map, with NOAA aerial photos as the fallback.

Map imagery in the picture above is from Google Maps.

This is a planning aid, not a safety tool.

## Built with

Next.js, TypeScript, MapLibre and deck.gl, on Vercel.
