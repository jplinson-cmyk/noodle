<?php

namespace App\Accounts;

use App\Audit\Audit;
use App\Models\PolicyAgreement;
use App\Models\SitePolicy;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** The only writer of site policies and agreements. Callers authorise first. */
final class SitePolicies
{
    /** @return Collection<int, SitePolicy> active policies whose current version this person has not agreed to */
    public static function pending(User $user): Collection
    {
        return self::pendingQuery($user)->orderBy('optional')->orderBy('id')->get();
    }

    /** @return Collection<int, SitePolicy> active policies this person, or a visitor, may read */
    public static function readable(?User $user): Collection
    {
        return SitePolicy::where('status', 'active')
            ->when($user === null, fn (Builder $policies) => $policies->where('audience', 'everyone'))
            ->orderBy('id')
            ->get();
    }

    /** True while the person cannot use the site before agreeing to something. */
    public static function blocks(User $user): bool
    {
        return self::pendingQuery($user)->where('optional', false)->exists();
    }

    /** @param  Collection<int, SitePolicy>  $policies */
    public static function agree(User $user, Collection $policies): void
    {
        DB::transaction(fn () => $policies->each(function (SitePolicy $policy) use ($user): void {
            $new = PolicyAgreement::insertOrIgnore([
                'policy_id' => $policy->id,
                'version' => $policy->version,
                'user_id' => $user->id,
                'agreed_at' => now(),
            ]);

            if ($new) {
                Audit::log('policy.agreed', $policy, data: ['title' => $policy->title, 'version' => $policy->version]);
            }
        }));
    }

    /**
     * A new version asks everyone to agree again. Agreements to the old version are kept.
     *
     * @param  array<string, mixed>  $data
     */
    public static function save(SitePolicy $policy, array $data, bool $newVersion): SitePolicy
    {
        return DB::transaction(function () use ($policy, $data, $newVersion) {
            $policy->fill($data);

            if ($newVersion && $policy->exists) {
                $policy->version++;
            }

            $policy->save();

            Audit::log($policy->wasRecentlyCreated ? 'policy.created' : 'policy.updated', $policy, data: [
                'title' => $policy->title,
                'status' => $policy->status,
                'version' => $policy->version,
            ]);

            return $policy;
        });
    }

    /** @throws ValidationException once anyone agreed, because agreements are a record that has to stay */
    public static function delete(SitePolicy $policy): void
    {
        DB::transaction(function () use ($policy) {
            if ($policy->agreements()->exists()) {
                throw ValidationException::withMessages(['policy' => __('People agreed to :title, so it is kept as a record. Switch it off instead.', ['title' => $policy->title])]);
            }

            Audit::log('policy.deleted', $policy, data: ['title' => $policy->title]);
            $policy->delete();
        });
    }

    /** @return Builder<SitePolicy> */
    private static function pendingQuery(User $user): Builder
    {
        return SitePolicy::where('status', 'active')->whereDoesntHave('agreements', fn (Builder $agreements) => $agreements
            ->where('user_id', $user->id)
            ->whereColumn('policy_agreements.version', 'policies.version'));
    }
}
