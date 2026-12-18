# zram swap (charon)

charon has 64 GB of RAM and an 8 GB swap partition on the NVMe drive
(`nvme0n1p2`, GPT type 8200). On 2026-12-18 the partition was full (8 GB of
8 GB used) while coding agents held about 20 GB and peaked at 56 GB, and the
kernel OOM killer had run several times. `hosts/charon/modules/zram.nix` adds a
compressed swap device in RAM in front of that partition.

## Settings

| Setting | Value | Why |
|---------|-------|-----|
| `zramSwap.algorithm` | `zstd` | Best ratio of the kernel's zram compressors (usually between 2:1 and 4:1 on program memory), at a CPU cost charon can afford |
| `zramSwap.memoryPercent` | `25` | The zram device holds up to 16 GB of uncompressed pages, which take about 4 to 8 GB of RAM once compressed |
| `zramSwap.priority` | `100` | Higher than the partition, so the kernel fills zram first |
| `vm.swappiness` | `180` | Above 100 tells the kernel that swapping is cheaper than dropping page cache, which is true when swap is RAM. The kernel documentation and the Arch wiki recommend 180 for zram |
| `vm.page-cluster` | `0` | Swap in one page at a time. Readahead helps a disk, not zram, where every extra page costs a decompression |

The NVMe partition is not declared as swap in Nix: `hosts/charon/modules/disko.nix`
only gives it its GPT type, and `systemd-gpt-auto-generator` finds it by that
type and activates it. It gets the default swap priority, which is negative,
so zram at 100 comes first. It stays as the fallback once zram is full. With `vm.swappiness = 180` the kernel also swaps to it more readily than
before once zram is full: if that shows as disk stalls, lower the swappiness to
100 or 133 rather than removing zram.

systemd-oomd is not enabled. The kernel OOM killer still decides, and the
herdr window runs in its own unit with a lower OOM score than the agents (see
[herdr.md](herdr.md#launch-on-linux-herdr-appservice)).

## Checking

After `nh os switch`:

```bash
swapon --show
zramctl
sysctl vm.swappiness vm.page-cluster
```

`swapon --show` lists `/dev/zram0` with priority 100 above `nvme0n1p2`.
`zramctl` shows `zstd`, the disk size (a quarter of RAM), and the data and
compressed sizes once it is used. Pages already on the partition stay there
until they are touched or `swapoff`/`swapon` moves them, which is not needed.
