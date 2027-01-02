# Aquatic Park Swim Planner

A 3D map of San Francisco's Aquatic Park that brings the current, wind and water temperature into one place, so swimmers can see what their swim will be like before they get in.

**[Open the planner](https://aquatic-park-3d.vercel.app)** · **[Use it in Claude](https://aquatic-park-3d.vercel.app/claude)**

![Aquatic Park from above, with moving lines showing the current](aquatic-park.jpg)

Built by Leela Sarukkai.

## The problem

Before every swim, you check the currents, the weather, the wind and the water temperature. Then you try to work out which way the water is flowing and where you should go.

That means pulling together a lot of different sources yourself. Each one has its own format and units, and most of them measure somewhere other than the cove. None of them tells you what the numbers mean for your swim.

Leela swims in the Bay and did this before every swim. This planner started from wanting to ask one question instead.

## What swimmers need

- One place to look before heading to the beach
- A plain answer, like "easy out, harder back", for the swims people really do
- The next few hours and not just now, to choose when to go
- To know what is measured and what is a forecast

## The solution

You open the map and see what the water is doing. Moving lines show the current, and the planner tells you when it will turn.

- Pick one of four regular swims and see if it will be calm, moderate or strong, and which way is harder.
- Move the time slider to look ahead, up to about 12 hours.
- See the wind and water temperature, and where each reading came from.

Here is what it said about the four swims on the afternoon of December 30, 2026:

| Swim | Average current | What the swimmer sees |
| --- | --- | --- |
| Far flag | 0.1 knots | Calm. Little current either way. |
| Cove loop | 0.1 knots | Calm lap. |
| East, past Hyde Street | 0.4 knots | Moderate. Easy out, harder back. |
| West, toward Fort Mason | 0.4 knots | Moderate. Harder out, easy back. |

### Where the data comes from

| What | Source |
| --- | --- |
| Current | NOAA's San Francisco Bay forecast model (SFBOFS) |
| Wind | NOAA's station at Crissy Field |
| Water temperature | The nearest USGS or NOAA sensor with a recent reading, starting with USGS at Pier 17 |
| City and shoreline | Google Maps 3D, with NOAA aerial photos as the backup |

## The planner in Claude

The planner also works inside Claude. You don't need an account with us or a sign-in. [Here's how to add it](https://aquatic-park-3d.vercel.app/claude).

It's an MCP-based app. MCP is a standard way for an AI assistant to use other apps. Ask "How's Aquatic Park right now?" or "Is the cove calm at 7?" and Claude calls the planner. The answer comes back as a card in the chat, with the four swims, a time slider and a button that opens the 3D map.

### The tools it uses

| Tool | What it does | Why it's there |
| --- | --- | --- |
| `aquatic_park_conditions` | Takes a time, or uses now, and returns the current, when it turns, the water temperature, the wind and how the four swims look. | So you can ask one question instead of checking every source. |
| `aquatic_park_view` | Loads the data for the card. Only the card uses it. | So the card can show the map and the time slider. |

### The guardrails

- **It can only read.** It can't book, post or change anything.
- **It doesn't need anything about you.** The only thing it takes is a time.
- **It says what is a forecast.** The current comes from NOAA's forecast, and every answer says so.
- **It doesn't guess.** It names the sensor behind each reading. If a reading is missing, it says so, and if the forecast doesn't load, it asks you to try again.
- **It's for planning, not safety.** Every answer says that too. Look at the water yourself before you get in.

## How we test it

The main question is whether a swimmer can trust what they see. These checks run every time the planner loads data:

- **Is the reading recent?** Old water temperature readings are skipped, and the next nearest sensor is used instead.
- **Is it clear where it came from?** There is no temperature sensor in the cove, so the answer in Claude names the sensor it used and how far away it is.
- **Is anything missing?** If the wind or water temperature can't be loaded, Claude says it is unavailable instead of guessing.
- **Does it reflect the whole swim?** Each route is worked out in 25 meter pieces. "Easy out, harder back" uses the forecast for the time a swimmer would reach each piece, so it catches a current that turns partway through.

The map and Claude use the same forecast and the same scoring rules, so both should give the same answer.

The current is a forecast, not a measurement. This is a planning aid, not a safety tool.

## Built with

Next.js, TypeScript, MapLibre and deck.gl, on Vercel. Map imagery in the picture above is from Google Maps.
