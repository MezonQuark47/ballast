// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Calendar
/// @notice Calendar months for monthly bills. Date formulas by Howard Hinnant.
/// @dev Unchecked because callers pass times that fit in 40 bits, far below any overflow.
library Calendar {
    /// @notice The same time of day one month later, on the wanted day or on the last day of a shorter month.
    function nextMonth(uint40 time, uint256 wantedDay) internal pure returns (uint40) {
        unchecked {
            (uint256 y, uint256 m,) = toDate(time / 1 days);
            uint256 first = toDays(y, m + 1, 1);
            uint256 length = toDays(y, m + 2, 1) - first;
            return uint40((first + (wantedDay < length ? wantedDay : length) - 1) * 1 days + time % 1 days);
        }
    }

    /// @param day Days since 1 January 1970.
    function toDate(uint256 day) internal pure returns (uint256 y, uint256 m, uint256 d) {
        unchecked {
            uint256 z = day + 719_468;
            uint256 doe = z % 146_097;
            uint256 yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
            uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
            uint256 mp = (5 * doy + 2) / 153;
            d = doy - (153 * mp + 2) / 5 + 1;
            m = mp < 10 ? mp + 3 : mp - 9;
            y = yoe + (z / 146_097) * 400 + (m < 3 ? 1 : 0);
        }
    }

    /// @param m Month from 1. 13 and 14 mean January and February of the next year.
    function toDays(uint256 y, uint256 m, uint256 d) internal pure returns (uint256) {
        unchecked {
            // Years start in March here, so a leap day is always the last day of a year.
            if (m < 3) (y, m) = (y - 1, m + 12);
            uint256 yoe = y % 400;
            uint256 doy = (153 * (m - 3) + 2) / 5 + d - 1;
            return (y / 400) * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
        }
    }
}
