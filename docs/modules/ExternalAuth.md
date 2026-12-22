# ExternalAuth — `oasis.externalAuth`

Source controller: [`ExternalAuthController.cs`](https://github.com/NextGenSoftwareUK/OASIS/blob/Development/ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Controllers/ExternalAuthController.cs)
Route prefix: `api/avatar/external`
4 operation(s).

All methods are generated 1:1 from the controller's real `[Http*]` routes (see
[Conventions](../README.md#calling-any-endpoint)). They take a single args
object: any key matching a `{token}` in the route is substituted into the
URL. GET sends remaining fields as query parameters; other methods send a JSON body.
For a declared body parameter, that named argument becomes the JSON body value and
other fields become query parameters. See [body binding](../body-binding.md).


## Methods

| Method | HTTP | Route | Route params |
| --- | --- | --- | --- |
| `providers` | GET | `api/avatar/external/providers` | – |
| `redeem` | POST | `api/avatar/external/redeem` | – |
| `start` | POST | `api/avatar/external/{provider}/start` | `provider` |
| `unlink` | DELETE | `api/avatar/external/{provider}` | `provider` |

## Example

```js
const oasis = new OASISClient({ baseUrl: '...' });
oasis.setToken(jwtToken); // or: await oasis.auth.login({ username, password })

const { isError, message, result } = await oasis.externalAuth.providers({});
if (isError) throw new Error(message);
console.log(result);
```

## Page binding (no cookies)

`start` needs `challenge` (lowercase hex SHA-256 of a random verifier the page keeps in `sessionStorage`) in its body and returns `{ authorizeUrl, state }`; the provider redirect lands on `returnUrl#external_ticket=...&flow=<state>&provider=...`. `redeem` takes `{ ticket, verifier }`. Only the page holding the verifier can redeem, so no cookie is set or read and `credentials: 'include'` is not needed (it works with third-party cookies blocked). Linking also needs the bearer token of a recent sign-in. The browser helper `oasis-external-signin.js` (Sign In With OASIS Avatar) does all of this.
