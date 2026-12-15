# بداية — طبقة السيرفر على Supabase

الملف ده هو اللي بيتنفذ في Supabase SQL Editor مرة واحدة. مفيش أي مفتاح هنا. التطبيق بيقرا `Project URL` و `anon key` من شاشة "ربط السيرفر" جوه الإعدادات، وبيتخزنوا في المتصفح على الجهاز بس.

---

## 1) خطوات عندك (٥ دقايق)

1. supabase.com → New project. الريجن: Frankfurt أو Ireland.
2. Authentication → Sign In / Providers → Email: شغّل. اقفل "Confirm email" لو مش عايز خطوة تأكيد.
3. Authentication → Users → Add user: اعمل حساب المدير (إيميل + باسورد).
4. Authentication → Providers → Email → اقفل **"Allow new users to sign up"** (مهم — شوف السبب في القسم 6).
5. SQL Editor → الصق كل الكود اللي تحت → Run.
6. SQL Editor → نفّذ سطر تحويل حسابك لمدير (القسم 4) بعد ما تبدّل الإيميل.
7. Settings → API: خد `Project URL` و `anon public key`.
8. افتح التطبيق → الإعدادات → "ربط السيرفر" → الصق الاتنين → "اختبار الاتصال".

> اللي بيتحط في التطبيق هو **anon** بس. مفتاح `service_role` ممنوع يظهر في الواجهة أو في أي محادثة.

---

## 2) الجداول اللي التطبيق بيقرا ويكتب فيها

كل الجداول اللي التطبيق بيكتب فيها معرّفها `text` (التطبيق بيولّد id بنفسه: `p1`، `i1797…`)، عشان مفيش تعارض بين الجهاز والسيرفر.

| الجدول | إيه اللي جواه | مين يكتب |
|---|---|---|
| `members` | الأعضاء المربوطين بحساب الدخول + الصلاحية | المدير |
| `shop_settings` | موقع المحل ونطاق الحضور (صف واحد) | المدير |
| `products` | المخزن | المدير |
| `vehicles` | العربيات + البضاعة اللي عليها (`items` jsonb) | المدير |
| `tickets` | التركيب والأعطال | الفني بتاعه، المدير الكل |
| `tasks` | المهام | الفني بتاعه، المدير الكل |
| `expenses` | المصاريف | المدير |
| `invoices` | الفواتير + حالة الاعتماد | الفني ينشئ `pending`، المدير يعتمد |
| `attendance` | الحضور بالموقع | العضو لنفسه، المدير الكل |
| `team_members` | قايمة الفريق (الاسم والدور والصورة) | المدير |
| `audit_log` | سجل تلقائي لكل تعديل | trigger |

قاعدة الاعتماد: الفاتورة اللي الفني بيعملها بتتكتب `approval = 'pending'`، وما بتحسبش في الإيرادات ولا الحسابات. المدير بس هو اللي يقدر يخليها `approved` (أو `rejected` مع سبب). الحماية دي في قاعدة البيانات نفسها (trigger + RLS)، مش في الواجهة بس.

---

## 3) كود SQL

```sql
-- ============ الصلاحيات ============
create table if not exists public.members (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  role text not null default 'technician'
    check (role in ('manager','technician','storekeeper','support')),
  phone text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.members where id = auth.uid() and active), 'none')
$$;

create or replace function public.is_manager()
returns boolean language sql stable as $$ select public.my_role() = 'manager' $$;

-- ============ بيانات المحل ============
create table if not exists public.shop_settings (
  id int primary key default 1 check (id = 1),
  label text not null default 'المحل',
  lat double precision not null default 31.1926,
  lng double precision not null default 31.5234,
  radius int not null default 100
);
insert into public.shop_settings (id) values (1) on conflict do nothing;

-- ============ المخزن والعربيات ============
create table if not exists public.products (
  id text primary key,
  name text not null,
  sku text,
  unit text default 'قطعة',
  qty numeric not null default 0,
  min numeric not null default 0,
  cost numeric not null default 0,
  price numeric not null default 0,
  place text,
  updated_at timestamptz not null default now()
);

create table if not exists public.vehicles (
  id text primary key,
  plate text,
  driver text,
  model text,
  phone text,
  photo text,
  items jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- ============ الشغل ============
create table if not exists public.tickets (
  id text primary key,
  title text,
  client text,
  assignee text,
  due text,
  priority text,
  status text,
  place text,
  updated_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id text primary key,
  title text,
  client text,
  assignee text,
  due text,
  priority text,
  status text,
  place text,
  updated_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id text primary key,
  title text,
  amount numeric not null default 0,
  category text,
  date text,
  note text,
  updated_at timestamptz not null default now()
);

-- ============ الفواتير والاعتماد ============
create table if not exists public.invoices (
  id text primary key,
  no text,
  customer text,
  total numeric not null default 0,
  paid numeric not null default 0,
  date text,
  note text,
  status text default 'open',
  approval text not null default 'pending'
    check (approval in ('pending','approved','rejected')),
  reject_reason text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  approved_by text,
  approved_at bigint
);

create or replace function public.guard_invoice()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not public.is_manager() then
      new.approval := 'pending';
      new.approved_by := null;
      new.approved_at := null;
      new.reject_reason := null;
    end if;
    return new;
  end if;
  if not public.is_manager() then
    if new.approval is distinct from old.approval then
      raise exception 'تغيير حالة الفاتورة صلاحية مدير';
    end if;
    if new.approved_by is distinct from old.approved_by then
      raise exception 'الاعتماد صلاحية مدير';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists invoices_guard on public.invoices;
create trigger invoices_guard before insert or update on public.invoices
for each row execute function public.guard_invoice();

-- ============ الحضور والفريق ============
create table if not exists public.attendance (
  id text primary key,
  member_ref text,
  member_name text,
  date text,
  in_at bigint,
  out_at bigint,
  place text,
  distance numeric,
  state text,
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);

create table if not exists public.team_members (
  id text primary key,
  name text,
  title text,
  phone text,
  photo text,
  updated_at timestamptz not null default now()
);

-- ============ السجل ============
create table if not exists public.audit_log (
  id bigserial primary key,
  actor uuid,
  action text not null,
  entity text not null,
  entity_id text,
  meta jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.log_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor, action, entity, entity_id, meta)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(new.id::text, old.id::text),
          case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end);
  return null;
end $$;

drop trigger if exists audit_invoices on public.invoices;
create trigger audit_invoices after insert or update or delete on public.invoices
for each row execute function public.log_change();

-- ============ RLS ============
alter table public.members       enable row level security;
alter table public.shop_settings enable row level security;
alter table public.products      enable row level security;
alter table public.vehicles      enable row level security;
alter table public.tickets       enable row level security;
alter table public.tasks         enable row level security;
alter table public.expenses      enable row level security;
alter table public.invoices      enable row level security;
alter table public.attendance    enable row level security;
alter table public.team_members  enable row level security;
alter table public.audit_log     enable row level security;

-- members
create policy members_read on public.members for select to authenticated
  using (public.is_manager() or id = auth.uid());
create policy members_write on public.members for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

-- shop_settings
create policy shop_read on public.shop_settings for select to authenticated using (true);
create policy shop_write on public.shop_settings for update to authenticated
  using (public.is_manager()) with check (public.is_manager());

-- products / vehicles / team_members: الكل يقرا، المدير يكتب
create policy products_read on public.products for select to authenticated using (true);
-- الكتابة: المدير أو مسؤول المخزن (اعتماد يوزيف 15 ديسمبر)
create policy products_write on public.products for all to authenticated
  using (public.is_manager() or public.my_role() = 'storekeeper')
  with check (public.is_manager() or public.my_role() = 'storekeeper');

create policy vehicles_read on public.vehicles for select to authenticated using (true);
create policy vehicles_write on public.vehicles for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

create policy team_read on public.team_members for select to authenticated using (true);
create policy team_write on public.team_members for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

-- tickets / tasks
create policy tickets_read on public.tickets for select to authenticated
  using (public.is_manager() or assignee = (select name from public.members where id = auth.uid()));
create policy tickets_write on public.tickets for all to authenticated
  using (public.is_manager()) with check (public.is_manager());
create policy tickets_field on public.tickets for update to authenticated
  using (assignee = (select name from public.members where id = auth.uid()))
  with check (assignee = (select name from public.members where id = auth.uid()));

create policy tasks_read on public.tasks for select to authenticated
  using (public.is_manager() or assignee = (select name from public.members where id = auth.uid()));
create policy tasks_write on public.tasks for all to authenticated
  using (public.is_manager()) with check (public.is_manager());
create policy tasks_field on public.tasks for update to authenticated
  using (assignee = (select name from public.members where id = auth.uid()))
  with check (assignee = (select name from public.members where id = auth.uid()));

-- invoices
create policy invoices_read on public.invoices for select to authenticated
  using (public.is_manager() or created_by = auth.uid());
create policy invoices_insert on public.invoices for insert to authenticated
  with check (created_by = auth.uid());
create policy invoices_update on public.invoices for update to authenticated
  using (public.is_manager() or created_by = auth.uid())
  with check (public.is_manager() or created_by = auth.uid());
create policy invoices_delete on public.invoices for delete to authenticated
  using (public.is_manager());

-- expenses: المدير بس
create policy expenses_all on public.expenses for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

-- attendance: العضو لنفسه، المدير الكل
create policy attendance_read on public.attendance for select to authenticated
  using (public.is_manager() or created_by = auth.uid());
create policy attendance_insert on public.attendance for insert to authenticated
  with check (created_by = auth.uid());
create policy attendance_update on public.attendance for update to authenticated
  using (public.is_manager() or created_by = auth.uid())
  with check (public.is_manager() or created_by = auth.uid());

-- audit_log: المدير يقرا
create policy audit_read on public.audit_log for select to authenticated
  using (public.is_manager());

-- ============ Realtime ============
alter publication supabase_realtime add table public.invoices;
alter publication supabase_realtime add table public.products;
alter publication supabase_realtime add table public.tickets;
alter publication supabase_realtime add table public.attendance;
alter publication supabase_realtime add table public.expenses;
alter publication supabase_realtime add table public.vehicles;
alter publication supabase_realtime add table public.tasks;
alter publication supabase_realtime add table public.team_members;
```

---

## 4) بعد التنفيذ: حساب المدير والفنيين

```sql
-- المدير: بدّل الإيميل
insert into public.members (id, name, role)
select id, 'المدير', 'manager' from auth.users where email = 'manager@example.com'
on conflict (id) do update set role = 'manager', active = true;

-- فني
insert into public.members (id, name, role)
select id, 'كريم عبد الله', 'technician' from auth.users where email = 'karim@example.com'
on conflict (id) do update set role = 'technician', active = true;
```

---

## 5) اللي بيتغير في التطبيق

- **شاشة "ربط السيرفر"** في الإعدادات: `Project URL` + `anon key`، بيتخزنوا في المتصفح، زر **اختبار الاتصال**، والحالة: غير متصل / جارٍ الاتصال / متصل / فيه طابور. وفيها آخر مزامنة وعدد العمليات المستنية.
- **من غير سيرفر**: التطبيق شغال زي ما هو بالظبط على الجهاز، مفيش أي طلب شبكة.
- **مع سيرفر**: أول ما تربط، التطبيق يقرا الجداول ويحطها محليًا، ويفضل مزامن (realtime على الفواتير والمخزن والمهام والحضور).
- **الطابور**: أي كتابة بتحصل أوفلاين أو السيرفر وقع، بتتحفظ في طابور وبتتبعت بالترتيب أول ما الاتصال يرجع. الطابور ما بيتمسحش لو الإرسال فشل.
- **دخول الأعضاء**: خانة الدخول بتقبل يوزر محلي (`admin` / `1234`) زي دلوقتي، أو إيميل + باسورد لحساب على السيرفر. لو الحساب ده مالوش صف في `members` (أو `active = false`)، التطبيق بيطلع شاشة "الحساب مش في الفريق" وبيمنع أي صلاحية أو كتابة — مفيش أي رجوع تلقائي لصلاحية فني. الحساب المحلي `admin` في وضع مفيش سيرفر زي ما هو.

---

## 6) حدود لازم تتقال

- لحد ما المشروع يتعمل ويتربط، الحالة هتظهر "غير متصل" بصدق، ومفيش أي بيانات بتوصل لأي سيرفر.
- المزامنة بين جهازين محتاجة نت في اللحظة؛ الطابور بيغطي الانقطاع المؤقت، مش تعديل نفس السجل من جهازين أوفلاين في نفس الوقت (حل التعارض مؤجل).
- رفع صور العربيات على Storage محتاج bucket وصلاحيات، خطوة تانية بعد الجداول.
- `attendance` بتتسجل باسم العضو المختار، والصف مربوط بحساب اللي سجّل (`created_by`).
- **التسجيل المفتوح خطر**: مفتاح anon عام بطبيعته، والقراءة متاحة لأي حساب مسجل على جداول المخزن والعربيات والفريق وبيانات المحل (الكتابة للمدير بس). لو "Allow new users to sign up" مفتوح، أي غريب يعمل حساب ويقرا مخزونك وقايمة فريقك. اقفله، واعمل الحسابات من Users بنفسك.

---

## 8) صورة البروفايل (جديد)

الاسم والصورة بيتحفظوا في جدول `members` وفي باكت تخزين اسمه `avatars`. نفّذ ده مرة واحدة:

```sql
-- عمود الصورة على جدول الأعضاء
alter table public.members add column if not exists avatar_url text;

-- باكت التخزين (public عشان الصورة تظهر على أي جهاز من غير توكن)
insert into storage.buckets (id, name, public)
values ('avatars','avatars', true)
on conflict (id) do update set public = true;

-- سياسات: أي عضو يرفع/يحدّث صورته، والقراءة للكل
drop policy if exists "avatars read"   on storage.objects;
drop policy if exists "avatars write"  on storage.objects;
drop policy if exists "avatars update" on storage.objects;

create policy "avatars read"   on storage.objects for select using (bucket_id = 'avatars');
create policy "avatars write"  on storage.objects for insert to authenticated with check (bucket_id = 'avatars');
create policy "avatars update" on storage.objects for update to authenticated using (bucket_id = 'avatars');
```

لو الخطوتين دول مش متعملين: الاسم بيتحفظ على السيرفر عادي، والصورة بتتحفظ على الجهاز بس، والتطبيق بيقول للمستخدم كده صراحةً بدل ما يفشل في صمت.

---

## 9) تفضيلات كل مستخدم (اللون) — تخص العضو

اللون (وصورة البروفايل) بقوا محفوظين على صف العضو نفسه مش على الجهاز، فالمستخدم بيلاقي نفس الشكل على أي موبايل. نفّذ ده بعد قسم 8 (الصور):

```sql
-- تفضيلات العضو (اللون وغيره) — jsonb
alter table public.members add column if not exists prefs jsonb not null default '{}'::jsonb;

-- العضو يعدّل اسمه وصورته ولونه بس، ومش يقدر يلمس دوره ولا صلاحياته
create or replace function public.save_my_profile(new_name text, new_avatar text, new_theme text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  update public.members set
    name       = coalesce(nullif(btrim(new_name), ''), name),
    avatar_url = coalesce(new_avatar, avatar_url),
    prefs      = case when new_theme is null then prefs
                      else jsonb_set(coalesce(prefs, '{}'::jsonb), '{theme}', to_jsonb(new_theme), true)
                 end
  where id = auth.uid();
end $$;

revoke all on function public.save_my_profile(text,text,text) from anon;
grant execute on function public.save_my_profile(text,text,text) to authenticated;
```

- الدالة دي بتشتغل بحقوق المالك (security definer) وبتمسح بس الأعمدة التلاتة (الاسم، الصورة، اللون) للعضو اللي عامل دخول — مش بتسمح بتغيير `role` ولا `active` ولا بيانات حد تاني.
- كلمة السر بتتغير من Supabase Auth نفسه (`auth.updateUser`) — مش من الجدول.
