# Places — `oasis.places`

Source controller: [`PlacesController.cs`](https://github.com/NextGenSoftwareUK/OASIS/blob/Development/ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Controllers/PlacesController.cs)
Route prefix: `api/places`
14 operation(s).

All methods are generated 1:1 from the controller's real `[Http*]` routes (see
[Conventions](../README.md#calling-any-endpoint)). They take a single args
object: any key matching a `{token}` in the route is substituted into the
URL. GET sends remaining fields as query parameters; other methods send a JSON body.
For a declared body parameter, that named argument becomes the JSON body value and
other fields become query parameters. See [body binding](../body-binding.md).

## Explicit JSON body parameters

- lightZones: args.sites is the JSON body value; other non-route fields are query parameters.

## Methods

| Method | HTTP | Route | Route params |
| --- | --- | --- | --- |
| `crossTime` | POST | `api/places/cross-time` | – |
| `forecast` | POST | `api/places/forecast` | – |
| `journal` | GET | `api/places/journal` | – |
| `journey` | POST | `api/places/journey` | – |
| `learn` | POST | `api/places/journal` | – |
| `lightZones` | POST | `api/places/light-zones` | – |
| `nearby` | GET | `api/places/nearby` | – |
| `observe` | POST | `api/places/observe` | – |
| `pairRankedSeat` | POST | `api/places/ranked-seat` | – |
| `presence` | GET | `api/places/presence` | – |
| `readPlanetLight` | GET | `api/places/planet-light` | – |
| `restoreLight` | POST | `api/places/light-mission` | – |
| `species` | POST | `api/places/species` | – |
| `visits` | GET | `api/places/visits` | – |

## Example

```js
const oasis = new OASISClient({ baseUrl: '...' });
oasis.setToken(jwtToken); // or: await oasis.auth.login({ username, password })

const { isError, message, result } = await oasis.places.crossTime({
    /* ...other fields per the request body */
  });
if (isError) throw new Error(message);
console.log(result);
```
