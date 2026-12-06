# BlurAppsAndroid (private)

The Android store apps, one folder each: `apps/<app>/app.config.json`, its icons and `apps/<app>/android/` (generated
by store-wrap). Signed builds come from the manual workflow **android-release** (Actions → android-release → Run
workflow → `all` or app names separated by spaces). It waits for the owner's approval in the `release` environment.
The upload key exists only as that environment's secrets; it is never in this repo.
