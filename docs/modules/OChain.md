# OChain — `oasis.oChain`

Source controller: [`OChainController.cs`](https://github.com/NextGenSoftwareUK/OASIS/blob/Development/ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Controllers/OChainController.cs)
Route prefix: `api/ochain`
2 operation(s).

All methods are generated 1:1 from the controller's real `[Http*]` routes (see
[Conventions](../README.md#calling-any-endpoint)). They take a single args
object: any key matching a `{token}` in the route is substituted into the
URL. GET sends remaining fields as query parameters; other methods send a JSON body.
For a declared body parameter, that named argument becomes the JSON body value and
other fields become query parameters. See [body binding](../body-binding.md).


## Methods

| Method | HTTP | Route | Route params |
| --- | --- | --- | --- |
| `getProof` | GET | `api/ochain/proof/{holonId}/{version}` | `holonId`, `version` |
| `verify` | GET | `api/ochain/verify/{holonId}` | `holonId` |

## Example

```js
const oasis = new OASISClient({ baseUrl: '...' });
oasis.setToken(jwtToken); // or: await oasis.auth.login({ username, password })

const { isError, message, result } = await oasis.oChain.getProof({
    holonId: '<holonId>',
    version: '<version>'
  });
if (isError) throw new Error(message);
console.log(result);
```
