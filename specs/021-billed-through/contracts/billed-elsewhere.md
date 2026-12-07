# Contract: `/api/v1/clients/:id/billed-elsewhere`

`GET ?tz=<IANA>&through=<YYYY-MM-DD>`: writes nothing. `200 { through,
marks, unmarks }`: `through` is the current date or `null`; `marks` and
`unmarks` are `{ entries, seconds }`, what `PUT` with the query's `through`
would change, an absent `through` meaning cleared.

`PUT ?tz=<IANA>`, body `{ through: YYYY-MM-DD | null }`: `200` in `GET`'s
shape, read after the write, its counts zero.

`404 ENTRY_NOT_FOUND` ("Client not found", as `GET /clients/:id` answers): not the caller's client. `422 VALIDATION_FAILED`:
a date that is not `YYYY-MM-DD`, or a bad zone.
