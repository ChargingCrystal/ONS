create or replace function public.dashboard() returns jsonb
language sql stable security invoker set search_path = '' as $$
  with calendar as (
    select generate_series(
      date_trunc('month', now() at time zone 'UTC') - interval '11 months',
      date_trunc('month', now() at time zone 'UTC'),
      interval '1 month'
    ) as month_start
  ),
  monthly_categories as (
    select date_trunc('month', created_at at time zone 'UTC') as month_start,
      category, count(*) as total
    from public.dates
    group by 1, 2
  ),
  monthly_totals as (
    select calendar.month_start, coalesce(sum(monthly_categories.total), 0) as total
    from calendar
    left join monthly_categories using (month_start)
    group by calendar.month_start
  ),
  meeting_days as (
    select distinct (meeting_at at time zone 'UTC')::date as meeting_day
    from public.dates
    where status = 'done'
      and meeting_at >= ((select min(month_start) from calendar) at time zone 'UTC')
      and meeting_at <= now()
  ),
  monthly_meeting_days as (
    select date_trunc('month', meeting_day::timestamp) as month_start, count(*) as total
    from meeting_days
    group by 1
  ),
  meeting_gaps as (
    select meeting_day - lag(meeting_day) over (order by meeting_day) as days
    from meeting_days
  )
  select jsonb_build_object(
    'serverTime', now(),
    'nextMeeting', (
      select to_jsonb(date)
      from public.dates as date
      where date.status = 'planned' and date.meeting_at >= now()
      order by date.meeting_at, date.id
      limit 1
    ),
    'categoriesByMonth', coalesce((
      select jsonb_agg(jsonb_build_object(
        'month', to_char(month_start, 'YYYY-MM'), 'category', category, 'total', total
      ) order by month_start, category)
      from monthly_categories
    ), '[]'::jsonb),
    'datesByMonth', (
      select jsonb_agg(jsonb_build_object(
        'month', to_char(month_start, 'YYYY-MM'), 'total', total
      ) order by month_start)
      from monthly_totals
    ),
    'meetingDaysByMonth', (
      select jsonb_agg(jsonb_build_object(
        'month', to_char(calendar.month_start, 'YYYY-MM'),
        'meetingDays', coalesce(monthly_meeting_days.total, 0)
      ) order by calendar.month_start)
      from calendar
      left join monthly_meeting_days using (month_start)
    ),
    'averageDaysBetweenMeetings', (select avg(days) from meeting_gaps)
  )
$$;

revoke all on function public.dashboard() from public, anon;
grant execute on function public.dashboard() to authenticated;
