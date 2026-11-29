# Search — `oasis.search`

Source controller: [`SearchController.cs`](https://github.com/NextGenSoftwareUK/OASIS/blob/Development/ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Controllers/SearchController.cs)
Route prefix: `api/search`
3 operation(s).

All methods are generated 1:1 from the controller's real `[Http*]` routes (see
[Conventions](../README.md#calling-any-endpoint)). They take a single args
object: any key matching a `{token}` in the route is substituted into the
URL. GET sends remaining fields as query parameters; other methods send a JSON body.
For a declared body parameter, that named argument becomes the JSON body value and
other fields become query parameters. See [body binding](../body-binding.md).


## Query body and caller identity

Use `search` (POST) for complex SearchParams JSON. Groups use an explicit `kind` discriminator (`text`, `number`, or `date`); put it first in each group. Nested field options use `holonSearchParams` or `avatarSearchParams`. `filterByMetaData` carries exact string key/value filters. `recursive: false` selects a shallow query; result child graphs are not eagerly loaded by the corrected API boundary.

AvatarId is bound to the authenticated caller by the 29 November WEB4 source correction. Keep `searchOnlyForCurrentAvatar: true` for owned records. Backend failures are real OASIS errors, not successful test data. Backend deployment/native acceptance is separate from this SDK's unchanged transport method. [Current source and evidence](https://github.com/NextGenSoftwareUK/OASIS/blob/work/gpt-oportal-data-search/Docs/WIP/HyperDrive-Providers/OPORTAL_DATA_SEARCH_2026-11-29.md).

## Methods

| Method | HTTP | Route | Route params |
| --- | --- | --- | --- |
| `get` | GET | `api/search/{searchParams}` | `searchParams` |
| `getRootBySearchParamsProviderType` | GET | `api/search/{searchParams}/{providerType}/{setGlobally}` | `searchParams`, `providerType`, `setGlobally` |
| `search` | POST | `api/search` | – |

## Example

```js
const oasis = new OASISClient({ baseUrl: '...' });
oasis.setToken(jwtToken); // or: await oasis.auth.login({ username, password })

const { isError, message, result } = await oasis.search.search({
  "searchOnlyForCurrentAvatar": true,
  "recursive": false,
  "searchGroups": [
    {
      "kind": "text",
      "searchQuery": "walk",
      "holonType": "All",
      "searchHolons": true,
      "searchAvatars": false,
      "holonSearchParams": {
        "searchAllFields": false,
        "name": true,
        "description": true,
        "metaData": false
      }
    }
  ]
});
if (isError) throw new Error(message);
console.log(result);
```
