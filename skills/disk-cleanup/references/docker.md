# Docker Desktop (Linux and macOS)

Read this when Docker Desktop is installed, or `~/.docker` or a `Docker.raw` shows up big in
the survey. For any Docker claim, check Docker's official docs first, with a fresh fetch
(Firecrawl with `maxAge: 0`, or Tavily) rather than memory or a cached page.

## The key lesson: Docker.raw is sparse

Docker Desktop keeps all images, containers, volumes and build cache in one disk image file
inside its VM. `Docker.raw` is a sparse file: its apparent size is the disk limit, and its
real size is the blocks written. Pruning inside Docker frees space in the VM's filesystem, but
the host only gets it back once the freed blocks are discarded from the file.

On 2026-12-02 (Ubuntu 24.04, Docker Desktop for Linux):

- `du -h Docker.raw`: 126G real. `du -h --apparent-size`: 128G.
- `docker system df`: only about 23 GB in use. Images 13.4 GB, containers 0.2 GB, volumes
  5.8 GB (5.6 GB reclaimable), build cache 3.4 GB.

So about 100 GB of the file was blocks Docker no longer used. Pruning alone would not have
given that back to the host.

Docker's docs say `ls -klsh Docker.raw` shows both numbers (real KB first, then the maximum),
and that many tools report the maximum size, not the real one. Docker Desktop's
Settings, Resources, Advanced also shows both.

## Before you start

- Docker Desktop must be running for any `docker` command here. If it is stopped, the survey
  can size `Docker.raw` but cannot list what is inside; say so in the report and ask the user
  to start it. Do not start or quit it yourself.
- Docker Desktop for Linux uses the `desktop-linux` context and its own socket
  (`~/.docker/desktop/docker.sock`). Check `docker context show` so the commands hit Desktop,
  not a separate Docker Engine.

## Steps

1. **Measure.**

   ```sh
   # Linux
   f=~/.docker/desktop/vms/0/data/Docker.raw
   # macOS
   f=~/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw
   du -h "$f"; du -h --apparent-size "$f"     # macOS du has no --apparent-size: use ls -klsh "$f"
   docker system df
   docker system df -v                        # per image, container, volume
   ```

   A large gap between the real size and `docker system df` means freed blocks have not gone
   back to the host. Put the gap in the report.

2. **Safe prune** (SAFE once the user approves Docker as a group; images download again):

   ```sh
   docker container prune -f
   docker image prune -a -f
   docker builder prune -f
   ```

   `image prune -a` removes every image no container uses, not only dangling ones.

3. **Volumes: ASK, one by one.** List them with `docker volume ls -f dangling=true` and show
   the names and sizes (`docker system df -v`). A dangling volume can hold an old project's
   database. Remove only the ones the user names: `docker volume rm <name>`. Never run
   `docker volume prune` or `docker system prune --volumes` without that review.

4. **Give the space back to the host, then measure again.**
   Docker's docs (Docker Desktop FAQs for Linux and Mac) say that after deleting images,
   space in a `Docker.raw` should come back within seconds, and a `Docker.qcow2` after a few
   minutes. They also say space is not freed when files are deleted inside running
   containers, and give this command to trigger reclamation:

   ```sh
   docker run --privileged --pid=host docker/desktop-reclaim-space
   ```

   An alternative some people use runs `fstrim` inside the VM:

   ```sh
   docker run --rm --privileged --pid=host alpine nsenter -t 1 -m -- fstrim -av
   ```

   The `fstrim` form is UNVERIFIED: no Docker doc found on 2026-12-02 describes it for Docker
   Desktop. Prefer the documented `docker/desktop-reclaim-space` image. Both need a privileged
   container, so they are ASK. Re-run step 1 afterwards and report the real size before and
   after. If the gap does not shrink, go to step 5 only with the user's approval.

   **Tested 2026-12-02 on Docker Desktop for Linux with the QEMU VMM: neither command shrinks
   the file.** `docker/desktop-reclaim-space` exited 0 with no output, and `fstrim -av` trimmed
   856 MiB inside the VM, but `Docker.raw` stayed at 126G. The reason is visible in `ps`: QEMU
   attaches the disk as `-drive file=...Docker.raw,format=raw` with no `discard=unmap`, so
   the guest's TRIM never reaches the host file. Check this before promising any reclaim.

4b. **Non-destructive compaction (keeps every image, container and volume).** Zero-fill the
   free space inside the VM, quit Docker Desktop, then punch holes in the host file:
   ```
   docker run --rm --privileged --pid=host alpine nsenter -t 1 -m -- \
     sh -c 'dd if=/dev/zero of=/var/lib/zero.fill bs=1M; sync; rm -f /var/lib/zero.fill; sync'
   systemctl --user stop docker-desktop      # or quit from the tray; the file must be closed
   fallocate --dig-holes ~/.docker/desktop/vms/0/data/Docker.raw
   du -h ~/.docker/desktop/vms/0/data/Docker.raw
   systemctl --user start docker-desktop
   ```
   `dd` ends with "No space left on device", which is expected. The host needs room for the
   file to reach its full apparent size during the fill. `--dig-holes` only deallocates
   blocks that are all zeros, so the guest reads exactly the same data. Offer this first when
   the user won't wipe the disk; back up named volumes with the tar command in step 3 anyway.

5. **Last resort: recreate the disk.** Either lower the disk image size limit (Settings,
   Resources, Advanced; in the late-2026 redesigned Settings it is **Settings, VM resources**)
   or use Troubleshoot, then **Clean up data**. Troubleshoot is no longer a bug icon: per
   Docker's docs (fetched 2026-12-02) open it from the **question-mark icon** at the top right
   of the Dashboard, or from the whale tray menu. The Dashboard footer shows
   `Disk: X used (limit Y)`, which is a quick way to see how much the disk really holds. Docker's docs say both
   delete the current disk image and all containers and images with it (settings stay).
   Volumes live in the same disk image, so **they are wiped too**. Always ASK, and first back
   up every volume the user still needs:

   ```sh
   docker run --rm -v <vol>:/v -v "$PWD":/b alpine tar czf /b/<vol>.tgz -C /v .
   ```

   Restore later with `docker volume create <vol>` and
   `docker run --rm -v <vol>:/v -v "$PWD":/b alpine tar xzf /b/<vol>.tgz -C /v`.

## Docker Engine (no Desktop)

Plain Docker Engine on Linux stores everything in `/var/lib/docker` on the host filesystem,
with no disk image. Sizing it needs sudo (`sudo du -sh /var/lib/docker`), so the user runs
that. `docker system df` still works without sudo for users in the `docker` group, and
`docker system prune` (plus the commands in step 2) frees host space directly. The volume
rule in step 3 still applies.

## Sources

- FAQs for Docker Desktop for Linux:
  https://docs.docker.com/desktop/troubleshoot-and-support/faqs/linuxfaqs/
- FAQs for Docker Desktop for Mac:
  https://docs.docker.com/desktop/troubleshoot-and-support/faqs/macfaqs/
- Troubleshoot Docker Desktop (the Clean up data option):
  https://docs.docker.com/desktop/troubleshoot-and-support/troubleshoot/

All three read on 2026-12-02.
