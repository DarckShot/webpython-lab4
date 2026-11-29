CREATE TABLE statements (
    run_id text NOT NULL,
    statement_id uuid NOT NULL,
    registration uuid NOT NULL,
    sequence integer NOT NULL CHECK (sequence > 0),
    statement jsonb NOT NULL,
    PRIMARY KEY (run_id, statement_id)
);
CREATE INDEX statements_registration ON statements (run_id, registration);
CREATE ROLE reader LOGIN PASSWORD 'local-reader';
GRANT SELECT ON statements TO reader;
