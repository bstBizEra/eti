-- Hospital network rule for guarantees of payment (ADR-042 amendment, 6 Dec 2026, Vily).
-- The hospital desk shows the package benefits from the traveller's trip; a guarantee of
-- payment is offered only at a hospital in the trip insurer's network, and elsewhere the
-- traveller pays the hospital and claims later. The network is the insurer's demonstration
-- marks (insurer_network_facilities, ADR-034), not a contract or a direct-billing agreement.
-- A found check now also keeps which package and placeholder insurer it found and whether
-- the checking facility is in that insurer's network, so a guarantee request can be held to
-- it. Still no traveller identity: a product id, a placeholder brand and a yes/no.
ALTER TABLE hospital_cover_check_trips
 ADD COLUMN product_id text CHECK(product_id ~ '^[a-z0-9-]{1,40}$'),
 ADD COLUMN insurer_id text CHECK(insurer_id ~ '^[a-z0-9-]{1,40}$'),
 ADD COLUMN in_network boolean;
GRANT INSERT(product_id,insurer_id,in_network) ON hospital_cover_check_trips TO etravel_runtime;
