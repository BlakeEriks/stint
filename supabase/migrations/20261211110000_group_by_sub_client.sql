-- An invoice can show one line per sub-client and rate
-- (`specs/020-sub-clients/`), a grouping beside the five it has.
alter table invoices drop constraint invoices_grouping_mode_check;
alter table invoices add constraint invoices_grouping_mode_check
  check (grouping_mode in ('summary','entry','task','project','sub_client','day'));
