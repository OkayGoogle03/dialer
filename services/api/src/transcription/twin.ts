/**
 * A call between two of your own users is recorded twice: dialled on one side, received on the other. This says that call_sessions
 * row `y` is the other record of row `x`.
 */
export const TWIN_OF = `y.id <> x.id AND y.direction <> x.direction AND y.from_number = x.from_number AND y.to_number = x.to_number
  AND y.started_at BETWEEN DATE_SUB(x.started_at, INTERVAL 15 SECOND) AND DATE_ADD(x.started_at, INTERVAL 15 SECOND)
  AND JSON_UNQUOTE(JSON_EXTRACT(y.metadata, '$.callServerId')) = JSON_UNQUOTE(JSON_EXTRACT(x.metadata, '$.callServerId'))`;
