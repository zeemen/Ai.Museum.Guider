# Read-only probe: query ASUS ACPI (ATKACPI) device state. No writes.
$code = @'
using System;
using System.Runtime.InteropServices;

public static class AsusAcpi
{
    public const uint DSTS = 0x53545344;
    public const uint ControlCode = 0x0022240C;

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr tmpl);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool DeviceIoControl(IntPtr h, uint code, byte[] inBuf, uint inSize, byte[] outBuf, uint outSize, out uint ret, IntPtr ov);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr h);

    public static int[] Get(uint deviceId)
    {
        IntPtr h = CreateFileW(@"\\.\ATKACPI", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (h == (IntPtr)(-1)) throw new Exception("CreateFile failed: " + Marshal.GetLastWin32Error());
        try
        {
            byte[] inBuf = new byte[8];
            BitConverter.GetBytes(DSTS).CopyTo(inBuf, 0);
            BitConverter.GetBytes(deviceId).CopyTo(inBuf, 4);
            byte[] outBuf = new byte[128];
            uint ret;
            if (!DeviceIoControl(h, ControlCode, inBuf, 8, outBuf, 128, out ret, IntPtr.Zero))
                throw new Exception("DeviceIoControl failed: " + Marshal.GetLastWin32Error());
            int[] r = new int[4];
            for (int i = 0; i < 4; i++) r[i] = BitConverter.ToInt32(outBuf, i * 4);
            return r;
        }
        finally { CloseHandle(h); }
    }
}
'@
Add-Type -TypeDefinition $code -Language CSharp | Out-Null

# Known device ids used by G-Helper / asusctl
$ids = [ordered]@{
  "PerfMode        0x00110019" = 0x00110019
  "GPUMode         0x00090020" = 0x00090020
  "FanMode         0x00110013" = 0x00110013
  "Adapter         0x00120002" = 0x00120002
  "ThrottlePolicy  0x00110020" = 0x00110020
}
foreach ($k in $ids.Keys) {
  try { $v = [AsusAcpi]::Get([uint32]$ids[$k]); Write-Output ("{0} -> {1}" -f $k, ($v -join ", ")) }
  catch { Write-Output ("{0} -> FAIL {1}" -f $k, $_.Exception.Message) }
}
