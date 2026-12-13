# HoloNETSandbox — `oasis.holoNETSandbox`

Source controller: [`HoloNETSandboxController.cs`](https://github.com/NextGenSoftwareUK/OASIS/blob/Development/ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Controllers/HoloNETSandboxController.cs)
Route prefix: `api/sandbox/holonet`
11 operation(s).

All methods are generated 1:1 from the controller's real `[Http*]` routes (see
[Conventions](../README.md#calling-any-endpoint)). They take a single args
object: any key matching a `{token}` in the route is substituted into the
URL. GET sends remaining fields as query parameters; other methods send a JSON body.
For a declared body parameter, that named argument becomes the JSON body value and
other fields become query parameters. See [body binding](../body-binding.md).


## Methods

| Method | HTTP | Route | Route params |
| --- | --- | --- | --- |
| `compare` | POST | `api/sandbox/holonet/compare` | – |
| `deleteData` | DELETE | `api/sandbox/holonet/data/{key}` | `key` |
| `getBoard` | GET | `api/sandbox/holonet/board` | – |
| `getData` | GET | `api/sandbox/holonet/data` | – |
| `getHyperNET` | GET | `api/sandbox/holonet/hypernet/{id}` | `id` |
| `getStatus` | GET | `api/sandbox/holonet/status` | – |
| `postToBoard` | POST | `api/sandbox/holonet/board` | – |
| `runDemo` | POST | `api/sandbox/holonet/demos/{name}` | `name` |
| `saveAndReadRecord` | POST | `api/sandbox/holonet/records` | – |
| `saveData` | PUT | `api/sandbox/holonet/data/{key}` | `key` |
| `startHyperNET` | POST | `api/sandbox/holonet/hypernet` | – |

## Example

```js
const oasis = new OASISClient({ baseUrl: '...' });
oasis.setToken(jwtToken); // or: await oasis.auth.login({ username, password })

const { isError, message, result } = await oasis.holoNETSandbox.compare({
    /* ...other fields per the request body */
  });
if (isError) throw new Error(message);
console.log(result);
```
