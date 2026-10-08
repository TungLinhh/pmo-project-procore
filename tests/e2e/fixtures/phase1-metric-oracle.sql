-- Independent SQL oracle over synthetic scratch facts. $1/$2 activity IDs, $3 project,
-- $4 as-of DATE, $5 since DATE. Does not call JavaScript metric functions.
WITH RECURSIVE
weights AS (SELECT schedule_item_id,weight FROM activity_metric_inputs WHERE project_id=$3),
calendar AS (SELECT working_weekdays AS weekdays FROM project_metric_policies WHERE project_id=$3),
weighted AS (
 SELECT s.*,w.weight,
  (SELECT dw.progress_pct FROM daily_work_items dw JOIN daily_reports dr ON dr.id=dw.daily_report_id
   WHERE dr.project_id=$3 AND dw.work_item_id=s.work_item_id AND dr.report_date<=$5::date ORDER BY dr.report_date DESC,dw.id DESC LIMIT 1) AS previous_progress
 FROM construction_schedule_items s JOIN weights w ON w.schedule_item_id=s.id WHERE s.project_id=$3
),
earned AS (SELECT SUM(weight*progress_pct)/SUM(weight)*100 AS value,SUM(weight*previous_progress)/SUM(weight)*100 AS previous FROM weighted),
working AS (SELECT COUNT(*)::numeric AS days FROM generate_series($5::date+1,$4::date,'1 day') d CROSS JOIN calendar c
 WHERE EXTRACT(isodow FROM d)::integer=ANY(c.weekdays) AND NOT EXISTS(SELECT 1 FROM site_holidays h WHERE (h.tenant_id IS NULL OR h.tenant_id=1) AND h.holiday_date=d::date)),
planned AS (
 SELECT SUM(w.weight*(SELECT COUNT(*)::numeric FROM generate_series(b.plan_start_date,LEAST(b.plan_end_date,$4::date),'1 day') d CROSS JOIN calendar c WHERE EXTRACT(isodow FROM d)::integer=ANY(c.weekdays))) /
 SUM(w.weight*(SELECT COUNT(*)::numeric FROM generate_series(b.plan_start_date,b.plan_end_date,'1 day') d CROSS JOIN calendar c WHERE EXTRACT(isodow FROM d)::integer=ANY(c.weekdays))) AS fraction
 FROM schedule_baseline_items b JOIN schedule_baselines sb ON sb.id=b.baseline_id JOIN weights w ON w.schedule_item_id=b.schedule_item_id WHERE sb.project_id=$3 AND sb.is_current
),
paths AS (
 SELECT s.id,ARRAY[s.id] AS path,s.plan_duration_days AS duration FROM construction_schedule_items s WHERE s.project_id=$3 AND NOT EXISTS(SELECT 1 FROM schedule_links l WHERE l.project_id=$3 AND l.successor_id=s.id)
 UNION ALL
 SELECT s.id,p.path||s.id,p.duration+s.plan_duration_days FROM paths p JOIN schedule_links l ON l.predecessor_id=p.id AND l.project_id=$3 JOIN construction_schedule_items s ON s.id=l.successor_id WHERE NOT s.id=ANY(p.path)
),
critical AS (SELECT ARRAY(SELECT DISTINCT unnest(path) AS id FROM paths WHERE duration=(SELECT MAX(duration) FROM paths) ORDER BY id) AS ids)
SELECT e.value AS earned_progress_pct,e.value/100/NULLIF(pl.fraction,0) AS spi,NULL::numeric AS cpi,
 (e.value-e.previous)/NULLIF(w.days,0) AS progress_rate_per_working_day,
 (e.value-e.previous)/NULLIF(w.days,0)*(SELECT cardinality(weekdays) FROM calendar) AS progress_rate_per_week,
 (SELECT GREATEST(0,MAX($4::date-plan_end_date)) FROM construction_schedule_items WHERE project_id=$3 AND progress_pct<1) AS delay_days,
 critical.ids AS critical_path_items,
 (SELECT COUNT(*) FROM issues WHERE project_id=$3 AND status NOT IN ('RESOLVED','CLOSED')) AS issues_open,
 (SELECT COUNT(*) FROM shop_drawings WHERE project_id=$3 AND status IN ('SUBMITTED','REVIEW','REJECTED') AND approval_date IS NULL) AS shop_approval_backlog,
 (SELECT COUNT(*) FROM materials WHERE project_id=$3 AND delivered_at IS NULL AND expected_delivery_at<$4::date) AS materials_overdue,
 (SELECT SUM(paid_amount) FROM payments WHERE project_id=$3)/(SELECT SUM(total_value) FROM contracts WHERE project_id=$3)*100-e.value AS payment_cash_vs_progress_pp,
 (SELECT COUNT(*) FROM project_history_events WHERE tenant_id=1 AND project_id=$3 AND operation<>'BOOTSTRAP' AND source_table IN ('projects','construction_schedule_items','schedule_links','schedule_baselines','schedule_baseline_items','activity_metric_inputs','project_metric_policies','kpi_targets','shop_drawings','materials','material_submittals','payments','payment_requests','payment_request_items','contracts','invoices','daily_reports','daily_work_items','daily_manpower','manpower_plans','manual_productivity_norms','issues') AND recorded_at>=$5::date) AS changes_since_count,
 NULL::numeric AS headcount_recommendation
FROM earned e CROSS JOIN planned pl CROSS JOIN working w CROSS JOIN critical WHERE $1::integer=ANY(critical.ids) AND $2::integer=ANY(critical.ids);
